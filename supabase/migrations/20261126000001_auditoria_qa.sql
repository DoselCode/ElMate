-- ElMate · arreglos de la auditoría QA (noviembre 2026). Es aditivo: no cambia ni borra datos.
--
--  1. NaN: Postgres acepta 'NaN' en numeric (también en numeric(12, 2)) y lo ordena por encima de todo
--     número, así que un CHECK como "total >= 0" no lo frena. Una venta con "quantity": "NaN" guardaba
--     total NaN y dejaba en NaN el arqueo, los ingresos y la ganancia. Ahora cada RPC rechaza NaN con un
--     mensaje claro y cada columna numérica tiene un CHECK que lo rechaza. (Infinito ya lo rechazan las
--     columnas y variables con precisión, numeric(12, 2): "numeric field overflow".)
--  2. Caja: la venta y el movimiento toman la caja con un bloqueo compartido y el cierre con uno
--     exclusivo, así nada cae en una caja que se está cerrando y dos cierres no se pisan.
--  3. save_product no deja pasar un producto de kg a unidad si el stock tiene decimales (quedaba un
--     stock que no se puede ajustar por unidad).
--  4. Las promos públicas solo cuentan y listan productos publicados (visibles, no archivados, variante
--     activa y con precio), igual que public_products.
-- Las funciones se redefinen con la misma firma: conservan dueño, permisos y validación de rol.

-- ---------------------------------------------------------------------------------------------
-- 1. Números válidos
-- ---------------------------------------------------------------------------------------------
-- Devuelve el número tal cual (null también) o corta con p_message si es NaN.
create or replace function public.valid_number(p_value numeric, p_message text) returns numeric
language plpgsql immutable set search_path = public as $$
begin
  if p_value = 'NaN'::numeric then
    raise exception '%', p_message;
  end if;
  return p_value;
end $$;

-- Solo la usan las funciones de abajo (corren como su dueño): nadie más la ejecuta.
revoke execute on function public.valid_number(numeric, text) from public, anon, authenticated;

-- CHECK "<columna> <> 'NaN'" en cada columna numérica. Se agrega NOT VALID (no revisa lo que ya hay, así
-- la migración no falla si alguna fila ya tiene NaN) y enseguida se intenta validar: si hay filas con
-- NaN, queda sin validar (igual rige para filas nuevas o editadas) y avisa cuál corregir.
do $$
declare
  c record;
  v_name text;
begin
  for c in
    select * from (values
      ('cash_movements', 'amount'),
      ('cash_sessions', 'opening_cash'), ('cash_sessions', 'expected_cash'), ('cash_sessions', 'counted_cash'),
      ('cash_sessions', 'difference'), ('cash_sessions', 'cash_left'),
      ('income_history', 'cash_amount'), ('income_history', 'other_amount'),
      ('payment_methods', 'adjustment_pct'),
      ('product_variants', 'price'), ('product_variants', 'compare_at_price'), ('product_variants', 'stock'),
      ('product_variants', 'min_stock'),
      ('promotion_items', 'promo_price'),
      ('sale_item_costs', 'unit_cost'),
      ('sale_items', 'quantity'), ('sale_items', 'unit_price'), ('sale_items', 'discount_pct'),
      ('sale_items', 'discount_amount'), ('sale_items', 'line_total'),
      ('sales', 'subtotal'), ('sales', 'discount_pct'), ('sales', 'discount_amount'), ('sales', 'adjustment_pct'),
      ('sales', 'adjustment_amount'), ('sales', 'total'), ('sales', 'net_amount'), ('sales', 'vat_amount'),
      ('stock_movements', 'quantity'), ('stock_movements', 'stock_after'),
      ('store_settings', 'vat_rate'),
      ('variant_costs', 'cost'), ('variant_costs', 'margin_pct')
    ) as t(tbl, col)
  loop
    v_name := c.tbl || '_' || c.col || '_not_nan';
    if not exists (select 1 from pg_constraint where conrelid = format('public.%I', c.tbl)::regclass and conname = v_name) then
      execute format('alter table public.%I add constraint %I check (%I <> %L::numeric) not valid', c.tbl, v_name, c.col, 'NaN');
    end if;
    begin
      execute format('alter table public.%I validate constraint %I', c.tbl, v_name);
    exception when check_violation then
      raise warning 'public.% tiene filas con NaN en %: la restricción % queda sin validar. Corregí esas filas y validala.',
        c.tbl, c.col, v_name;
    end;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 2. Stock: ingresos, ajustes y recuentos sin NaN
-- ---------------------------------------------------------------------------------------------
create or replace function public.register_stock_in(
  p_variant_id uuid, p_quantity numeric, p_unit_cost numeric default null, p_reason text default null
) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
begin
  perform public.require_admin();
  perform public.valid_number(p_quantity, 'Cantidad inválida');
  perform public.valid_number(p_unit_cost, 'Costo inválido');
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'La cantidad tiene que ser mayor a cero';
  end if;
  insert into public.stock_movements (variant_id, type, quantity, reason)
  values (p_variant_id, 'ingreso', p_quantity, nullif(btrim(p_reason), ''))
  returning id into v_id;

  if p_unit_cost is not null then
    insert into public.variant_costs (variant_id, cost) values (p_variant_id, p_unit_cost)
    on conflict (variant_id) do update set cost = excluded.cost;
  end if;
  return v_id;
end $$;

create or replace function public.adjust_stock(p_variant_id uuid, p_delta numeric, p_reason text) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
begin
  perform public.require_admin();
  perform public.valid_number(p_delta, 'Cantidad inválida');
  insert into public.stock_movements (variant_id, type, quantity, reason)
  values (p_variant_id, 'ajuste', p_delta, nullif(btrim(p_reason), ''))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.count_stock(p_variant_id uuid, p_counted numeric, p_reason text default null)
returns numeric
language plpgsql security definer set search_path = public as $$
declare
  v_current numeric(12, 3);
  v_delta numeric(12, 3);
begin
  perform public.require_admin();
  perform public.valid_number(p_counted, 'Cantidad inválida');
  if p_counted is null or p_counted < 0 then
    raise exception 'El stock contado no puede ser negativo';
  end if;

  select stock into v_current from public.product_variants where id = p_variant_id for update;
  if not found then
    raise exception 'La variante no existe';
  end if;

  v_delta := p_counted - v_current;
  if v_delta <> 0 then
    insert into public.stock_movements (variant_id, type, quantity, reason)
    values (p_variant_id, 'ajuste', v_delta,
            'Recuento (había ' || trim_scale(v_current) || ')' || coalesce(': ' || nullif(btrim(p_reason), ''), ''));
  end if;
  return v_delta;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 3. Caja: montos sin NaN y bloqueo de la sesión
-- ---------------------------------------------------------------------------------------------
create or replace function public.open_cash_session(p_register_id uuid, p_opening_cash numeric) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  perform public.require_staff();
  perform public.valid_number(p_opening_cash, 'Monto inválido');
  if exists (select 1 from public.cash_sessions where register_id = p_register_id and status = 'abierta') then
    raise exception 'La caja ya está abierta';
  end if;
  insert into public.cash_sessions (register_id, opening_cash)
  values (p_register_id, p_opening_cash) returning id into v_id;
  return v_id;
end $$;

-- El bloqueo compartido deja cargar varios movimientos y ventas a la vez, pero espera a un cierre en
-- curso (y después ve la caja cerrada); el cierre espera a que terminen los que ya la tomaron.
create or replace function public.add_cash_movement(
  p_session_id uuid, p_type public.cash_movement_type, p_amount numeric, p_reason text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  perform public.require_staff();
  perform public.valid_number(p_amount, 'Monto inválido');
  perform 1 from public.cash_sessions where id = p_session_id and status = 'abierta' for share;
  if not found then
    raise exception 'La caja no está abierta';
  end if;
  insert into public.cash_movements (session_id, type, amount, reason)
  values (p_session_id, p_type, p_amount, p_reason) returning id into v_id;
  return v_id;
end $$;

create or replace function public.close_cash_session(
  p_session_id uuid, p_counted_cash numeric, p_cash_left numeric default 0, p_notes text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_expected numeric(12, 2);
begin
  perform public.require_staff();
  perform public.valid_number(p_counted_cash, 'Monto inválido');
  perform public.valid_number(p_cash_left, 'Monto inválido');
  if p_cash_left > p_counted_cash then
    raise exception 'El efectivo que queda en caja no puede superar al contado';
  end if;

  -- Bloqueo exclusivo hasta el final: las ventas y movimientos en curso terminan antes de calcular el
  -- arqueo, los que lleguen después ven la caja cerrada y un segundo cierre espera y falla.
  perform 1 from public.cash_sessions where id = p_session_id and status = 'abierta' for update;
  if not found then
    raise exception 'La caja no está abierta';
  end if;

  select expected_cash into v_expected from public.cash_session_summary where session_id = p_session_id;

  update public.cash_sessions set
    status = 'cerrada', expected_cash = v_expected, counted_cash = p_counted_cash,
    difference = p_counted_cash - v_expected, cash_left = p_cash_left,
    closed_by = auth.uid(), closed_at = now(), notes = nullif(btrim(p_notes), '')
   where id = p_session_id and status = 'abierta';
  if not found then
    raise exception 'La caja no está abierta';
  end if;
  return p_session_id;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 4. Venta: igual que en 20261021000000, con cantidades y descuentos sin NaN y la caja bloqueada
-- ---------------------------------------------------------------------------------------------
create or replace function public.create_sale(
  p_session_id uuid,
  p_payment_method_id uuid,
  p_items jsonb,
  p_discount numeric default 0,
  p_customer text default null,
  p_notes text default null,
  p_discount_is_pct boolean default false
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_cfg public.store_settings;
  v_pm public.payment_methods;
  v_sale_id uuid := gen_random_uuid();
  v_item jsonb;
  v_var record;
  v_qty numeric(12, 3);
  v_gross numeric(12, 2);
  v_line_pct numeric(5, 2);
  v_line_amount numeric;
  v_line_discount numeric(12, 2);
  v_line numeric(12, 2);
  v_item_id uuid;
  v_subtotal numeric(12, 2) := 0;
  v_discount numeric(12, 2);
  v_base numeric(12, 2);
  v_adjustment numeric(12, 2);
  v_total numeric(12, 2);
  v_net numeric(12, 2);
  v_vat numeric(12, 2);
begin
  perform public.require_staff();

  -- Bloqueo compartido hasta el final de la venta (ver add_cash_movement)
  perform 1 from public.cash_sessions where id = p_session_id and status = 'abierta' for share;
  if not found then
    raise exception 'La caja no está abierta';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'La venta no tiene productos';
  end if;

  select * into v_pm from public.payment_methods where id = p_payment_method_id and active;
  if not found then
    raise exception 'Elegí una forma de pago válida';
  end if;

  select * into v_cfg from public.store_settings where id = 1;

  insert into public.sales (id, session_id, customer_name, payment_method_id, payment_method_name, payment_is_cash, notes)
  values (v_sale_id, p_session_id, nullif(btrim(p_customer), ''), v_pm.id, v_pm.name, v_pm.is_cash, nullif(btrim(p_notes), ''));

  for v_item in select e from jsonb_array_elements(p_items) e loop
    v_qty := public.valid_number((v_item ->> 'quantity')::numeric, 'Cantidad inválida');
    if v_qty is null or v_qty <= 0 then
      raise exception 'Cantidad inválida';
    end if;

    select pv.id, pv.sku, pv.price, pv.active, pv.attributes,
           pr.name as product_name, pr.option_names, pr.archived_at, pr.unit, pr.track_stock,
           coalesce(vc.cost, 0) as cost
      into v_var
      from public.product_variants pv
      join public.products pr on pr.id = pv.product_id
      left join public.variant_costs vc on vc.variant_id = pv.id
     where pv.id = (v_item ->> 'variant_id')::uuid;

    if not found or not v_var.active or v_var.archived_at is not null then
      raise exception 'Hay un producto que ya no está disponible';
    end if;
    if v_var.unit = 'unidad' and v_qty <> trunc(v_qty) then
      raise exception 'Las cantidades de "%" son por unidad, sin decimales', v_var.product_name;
    end if;

    v_gross := round(v_var.price * v_qty, 2);

    -- Descuento de la línea: en % o en monto, nunca más que la línea
    v_line_pct := nullif(public.valid_number((v_item ->> 'discount_pct')::numeric, 'Descuento inválido'), 0);
    v_line_amount := public.valid_number((v_item ->> 'discount_amount')::numeric, 'Descuento inválido');
    if v_line_pct is not null and v_line_amount is not null and v_line_amount <> 0 then
      raise exception 'Cada producto lleva un descuento en %% o en monto, no los dos';
    end if;
    if v_line_pct is not null then
      if v_line_pct < 0 or v_line_pct > 100 then
        raise exception 'El descuento de "%" tiene que estar entre 0 y 100 %%', v_var.product_name;
      end if;
      v_line_discount := round(v_gross * v_line_pct / 100, 2);
    else
      v_line_discount := coalesce(v_line_amount, 0);
      if v_line_discount < 0 or v_line_discount > v_gross then
        raise exception 'El descuento de "%" no puede ser negativo ni mayor al importe del producto', v_var.product_name;
      end if;
    end if;

    v_line := v_gross - v_line_discount;
    v_subtotal := v_subtotal + v_line;

    insert into public.sale_items (sale_id, variant_id, product_name, variant_label, sku, quantity, unit_price,
                                   discount_pct, discount_amount, line_total)
    values (v_sale_id, v_var.id, v_var.product_name, public.variant_label(v_var.attributes, v_var.option_names),
            v_var.sku, v_qty, v_var.price, v_line_pct, v_line_discount, v_line)
    returning id into v_item_id;

    insert into public.sale_item_costs (sale_item_id, unit_cost) values (v_item_id, v_var.cost);

    -- Los productos sin control de stock (grabados) se venden sin mover inventario
    if v_var.track_stock then
      insert into public.stock_movements (variant_id, type, quantity, sale_id)
      values (v_var.id, 'venta', -v_qty, v_sale_id);
    end if;
  end loop;

  -- Descuento general, sobre el subtotal ya descontado por línea
  perform public.valid_number(p_discount, 'Descuento inválido');
  if p_discount is null or p_discount < 0 then
    raise exception 'El descuento no puede ser negativo';
  end if;
  if p_discount_is_pct then
    if p_discount > 100 then
      raise exception 'El descuento tiene que estar entre 0 y 100 %%';
    end if;
    v_discount := round(v_subtotal * p_discount / 100, 2);
  else
    if p_discount > v_subtotal then
      raise exception 'El descuento no puede ser negativo ni mayor al subtotal';
    end if;
    v_discount := p_discount;
  end if;

  v_base := v_subtotal - v_discount;
  v_adjustment := round(v_base * v_pm.adjustment_pct / 100, 2);
  v_total := v_base + v_adjustment;

  if v_cfg.show_vat then
    v_net := round(v_total / (1 + v_cfg.vat_rate / 100), 2);
    v_vat := v_total - v_net;
  else
    v_net := v_total;
    v_vat := 0;
  end if;

  update public.sales set
    subtotal = v_subtotal, discount_amount = v_discount,
    discount_pct = case when p_discount_is_pct and p_discount > 0 then p_discount end,
    adjustment_pct = v_pm.adjustment_pct, adjustment_amount = v_adjustment,
    total = v_total, net_amount = v_net, vat_amount = v_vat
   where id = v_sale_id;

  return v_sale_id;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 5. save_product(): igual que en 20261113000000, con precios, costos y stock sin NaN y sin pasar de
--    kg a unidad con stock con decimales (por unidad no se puede ajustar una fracción)
-- ---------------------------------------------------------------------------------------------
create or replace function public.save_product(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_unit text := coalesce(nullif(p ->> 'unit', ''), 'unidad');
  v jsonb;
  v_variant_id uuid;
  v_is_new boolean;
  v_keep uuid[] := '{}';
  v_initial numeric(12, 3);
begin
  perform public.require_admin();

  if jsonb_typeof(p -> 'variants') is distinct from 'array' or jsonb_array_length(p -> 'variants') = 0 then
    raise exception 'El producto necesita al menos una variante';
  end if;

  if v_id is null then
    insert into public.products (name, slug, description, category_id, supplier_id, brand, unit, track_stock,
                                 option_names, images, is_visible, badge, is_featured, show_in_news, web_order, customization_label)
    values (
      p ->> 'name', p ->> 'slug', coalesce(p ->> 'description', ''),
      nullif(p ->> 'category_id', '')::uuid, nullif(p ->> 'supplier_id', '')::uuid,
      nullif(btrim(p ->> 'brand'), ''), v_unit,
      coalesce((p ->> 'track_stock')::boolean, true),
      array(select jsonb_array_elements_text(p -> 'option_names')),
      array(select jsonb_array_elements_text(p -> 'images')),
      coalesce((p ->> 'is_visible')::boolean, true), nullif(p ->> 'badge', ''),
      coalesce((p ->> 'is_featured')::boolean, false), coalesce((p ->> 'show_in_news')::boolean, true),
      nullif(p ->> 'web_order', '')::integer, nullif(btrim(p ->> 'customization_label'), '')
    ) returning id into v_id;
  else
    if v_unit = 'unidad' and exists (
      select 1 from public.product_variants where product_id = v_id and stock <> trunc(stock)
    ) then
      raise exception 'No se puede pasar a unidades: el stock tiene decimales. Ajustalo primero.';
    end if;

    update public.products set
      name = p ->> 'name', slug = p ->> 'slug', description = coalesce(p ->> 'description', ''),
      category_id = nullif(p ->> 'category_id', '')::uuid, supplier_id = nullif(p ->> 'supplier_id', '')::uuid,
      brand = nullif(btrim(p ->> 'brand'), ''), unit = v_unit,
      track_stock = coalesce((p ->> 'track_stock')::boolean, true),
      option_names = array(select jsonb_array_elements_text(p -> 'option_names')),
      images = array(select jsonb_array_elements_text(p -> 'images')),
      is_visible = coalesce((p ->> 'is_visible')::boolean, true), badge = nullif(p ->> 'badge', ''),
      is_featured = case when p ? 'is_featured' then coalesce((p ->> 'is_featured')::boolean, false) else is_featured end,
      show_in_news = case when p ? 'show_in_news' then coalesce((p ->> 'show_in_news')::boolean, true) else show_in_news end,
      web_order = case when p ? 'web_order' then nullif(p ->> 'web_order', '')::integer else web_order end,
      customization_label = case when p ? 'customization_label' then nullif(btrim(p ->> 'customization_label'), '') else customization_label end,
      archived_at = null
     where id = v_id;
    if not found then
      raise exception 'El producto no existe';
    end if;
  end if;

  for v in select e from jsonb_array_elements(p -> 'variants') e loop
    v_variant_id := nullif(v ->> 'id', '')::uuid;
    v_is_new := v_variant_id is null;

    if v_is_new then
      insert into public.product_variants (product_id, sku, barcode, attributes, price, compare_at_price, min_stock, image, active)
      values (
        v_id, upper(coalesce(nullif(btrim(v ->> 'sku'), ''), public.next_sku())),
        nullif(btrim(v ->> 'barcode'), ''), coalesce(v -> 'attributes', '{}'::jsonb),
        public.valid_number((v ->> 'price')::numeric, 'Precio inválido'),
        public.valid_number((v ->> 'compare_at_price')::numeric, 'Precio anterior inválido'),
        coalesce(public.valid_number((v ->> 'min_stock')::numeric, 'Stock mínimo inválido'), 0),
        nullif(v ->> 'image', ''), coalesce((v ->> 'active')::boolean, true)
      ) returning id into v_variant_id;

      v_initial := coalesce(public.valid_number((v ->> 'initial_stock')::numeric, 'Stock inicial inválido'), 0);
      if v_initial > 0 then
        insert into public.stock_movements (variant_id, type, quantity, reason)
        values (v_variant_id, 'ingreso', v_initial, 'Stock inicial');
      end if;
    else
      update public.product_variants set
        sku = upper(coalesce(nullif(btrim(v ->> 'sku'), ''), sku)), barcode = nullif(btrim(v ->> 'barcode'), ''),
        attributes = coalesce(v -> 'attributes', '{}'::jsonb),
        price = public.valid_number((v ->> 'price')::numeric, 'Precio inválido'),
        compare_at_price = public.valid_number((v ->> 'compare_at_price')::numeric, 'Precio anterior inválido'),
        min_stock = coalesce(public.valid_number((v ->> 'min_stock')::numeric, 'Stock mínimo inválido'), 0),
        image = nullif(v ->> 'image', ''),
        active = coalesce((v ->> 'active')::boolean, true)
       where id = v_variant_id and product_id = v_id;
      if not found then
        raise exception 'La variante % no pertenece al producto', v_variant_id;
      end if;
    end if;

    if v_is_new or v ? 'cost' or v ? 'margin_pct' then
      insert into public.variant_costs (variant_id, cost, margin_pct)
      values (v_variant_id, coalesce(public.valid_number((v ->> 'cost')::numeric, 'Costo inválido'), 0),
              public.valid_number((v ->> 'margin_pct')::numeric, '% de ganancia inválido'))
      on conflict (variant_id) do update set cost = excluded.cost, margin_pct = excluded.margin_pct;
    end if;

    v_keep := v_keep || v_variant_id;
  end loop;

  update public.product_variants set active = false where product_id = v_id and id <> all (v_keep) and active;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 6. Promociones: precios sin NaN y vistas públicas solo con productos publicados
-- ---------------------------------------------------------------------------------------------
-- Igual que en 20261118000000, con el precio promocional validado.
create or replace function public.save_promotion(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_items jsonb := coalesce(p -> 'items', '[]'::jsonb);
begin
  perform public.require_admin();
  if jsonb_typeof(v_items) is distinct from 'array' then
    raise exception 'Los productos de la promo tienen que ser una lista';
  end if;

  if v_id is null then
    insert into public.promotions (name, slug, description, active, starts_at, ends_at, show_card, card_title, card_text, card_cta, card_image)
    values (
      btrim(p ->> 'name'), p ->> 'slug', coalesce(p ->> 'description', ''),
      coalesce((p ->> 'active')::boolean, true), coalesce(nullif(p ->> 'starts_at', '')::timestamptz, now()),
      nullif(p ->> 'ends_at', '')::timestamptz, coalesce((p ->> 'show_card')::boolean, false),
      nullif(btrim(p ->> 'card_title'), ''), nullif(btrim(p ->> 'card_text'), ''), nullif(btrim(p ->> 'card_cta'), ''),
      nullif(btrim(p ->> 'card_image'), '')
    ) returning id into v_id;
  else
    update public.promotions set
      name = btrim(p ->> 'name'), slug = p ->> 'slug', description = coalesce(p ->> 'description', ''),
      active = coalesce((p ->> 'active')::boolean, true),
      starts_at = coalesce(nullif(p ->> 'starts_at', '')::timestamptz, starts_at),
      ends_at = nullif(p ->> 'ends_at', '')::timestamptz,
      show_card = coalesce((p ->> 'show_card')::boolean, false),
      card_title = nullif(btrim(p ->> 'card_title'), ''), card_text = nullif(btrim(p ->> 'card_text'), ''),
      card_cta = nullif(btrim(p ->> 'card_cta'), ''),
      card_image = nullif(btrim(p ->> 'card_image'), '')
     where id = v_id;
    if not found then
      raise exception 'La promoción no existe';
    end if;
    delete from public.promotion_items where promotion_id = v_id;
  end if;

  insert into public.promotion_items (promotion_id, variant_id, promo_price)
  select v_id, (e ->> 'variant_id')::uuid, public.valid_number((e ->> 'promo_price')::numeric, 'Precio de promoción inválido')
  from jsonb_array_elements(v_items) e;

  return v_id;
end $$;

-- Mismas columnas y orden que antes. Se borran y se vuelven a crear (no "create or replace") por si en
-- alguna base quedaron con otro orden de columnas (como pasó con public_store_info). Nada depende de ellas.
drop view if exists public.public_promotion_products;
drop view if exists public.public_promotions;

create view public.public_promotions as
select lp.id, lp.name, lp.slug, lp.description, lp.show_card, lp.card_title, lp.card_text, lp.card_cta, lp.starts_at, lp.ends_at,
       (select count(distinct pv.product_id)::integer
          from public.promotion_items pi
          join public.product_variants pv on pv.id = pi.variant_id
          join public.products p on p.id = pv.product_id
         where pi.promotion_id = lp.id
           and pv.active and pv.price > 0 and p.is_visible and p.archived_at is null) as product_count,
       lp.card_image
from public.live_promotions lp;

create view public.public_promotion_products as
select distinct lp.slug as promotion_slug, pv.product_id
from public.live_promotions lp
join public.promotion_items pi on pi.promotion_id = lp.id
join public.product_variants pv on pv.id = pi.variant_id
join public.products p on p.id = pv.product_id
where pv.active and pv.price > 0 and p.is_visible and p.archived_at is null;

revoke all on public.public_promotions, public.public_promotion_products from anon, authenticated;
grant select on public.public_promotions, public.public_promotion_products to anon, authenticated;
