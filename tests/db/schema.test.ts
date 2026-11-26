import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { slugify } from "../../src/shared/slug";

const root = path.resolve(__dirname, "../..");
const migrationsDir = path.join(root, "supabase/migrations");

let db: PGlite;
let adminId: string;
let staffId: string;
let registerId: string;

// Filas de pruebas: se leen campos sueltos, no vale la pena tipar cada consulta
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

/** Ejecuta fn con el rol y el usuario de la API (como lo haría PostgREST). */
async function as<T>(user: "anon" | string, fn: () => Promise<T>): Promise<T> {
  if (user === "anon") {
    await db.exec(`set role anon; select set_config('request.jwt.claim.sub', '', false);`);
  } else {
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${user}', false);`);
  }
  try {
    return await fn();
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
  }
}

async function rows(sql: string, params: unknown[] = []): Promise<Row[]> {
  return (await db.query<Row>(sql, params)).rows;
}

async function saveProduct(user: string, product: Row): Promise<string> {
  const [r] = await as(user, () => rows("select public.save_product($1::jsonb) as id", [JSON.stringify(product)]));
  return r.id;
}

const mate = {
  name: "Mate Imperial",
  slug: "mate-imperial",
  description: "Calabaza forrada en cuero",
  option_names: ["Color", "Tamaño"],
  variants: [
    { sku: "mate-neg-g", attributes: { Color: "Negro", Tamaño: "Grande" }, price: 10000, cost: 6000, min_stock: 2, initial_stock: 5 },
    { sku: "mate-mar-c", attributes: { Color: "Marrón", Tamaño: "Chico" }, price: 8000, cost: 5000, min_stock: 1, initial_stock: 3 },
  ],
};

/** Variante por SKU, con stock y mínimo como número (numeric llega como texto). */
async function variantBySku(sku: string): Promise<Row> {
  const [v] = await rows("select * from public.product_variants where sku = $1", [sku]);
  return v && { ...v, stock: Number(v.stock), min_stock: Number(v.min_stock) };
}

async function paymentMethod(name: string): Promise<string> {
  const [r] = await rows("select id from public.payment_methods where name = $1", [name]);
  return r.id;
}

/** Venta como la carga el panel: forma de pago por nombre y descuento general opcional (monto o %). */
async function sell(user: string, session: string, method: string, items: Row[], discount = 0, discountIsPct = false): Promise<Row> {
  const pm = await paymentMethod(method);
  const [r] = await as(user, () =>
    rows("select public.create_sale($1, $2, $3::jsonb, $4, null, null, $5) as id", [session, pm, JSON.stringify(items), discount, discountIsPct]),
  );
  const [sale] = await rows("select * from public.sales where id = $1", [r.id]);
  return sale;
}

async function openCash(user: string, opening = 1000): Promise<string> {
  const [r] = await as(user, () => rows("select public.open_cash_session($1, $2) as id", [registerId, opening]));
  return r.id;
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(readFileSync(path.join(__dirname, "supabase-stub.sql"), "utf8"));
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith(".sql") && !f.includes("storage")).sort()) {
    await db.exec(readFileSync(path.join(migrationsDir, file), "utf8"));
  }
  const [a] = await rows("insert into auth.users (email) values ('admin@elmate.test') returning id");
  const [s] = await rows("insert into auth.users (email) values ('caja@elmate.test') returning id");
  adminId = a.id;
  staffId = s.id;
  registerId = (await rows("select id from public.registers limit 1"))[0].id;
});

afterAll(async () => {
  await db.close();
});

describe("usuarios y roles", () => {
  it("el primer usuario es admin y el siguiente empleado", async () => {
    const profiles = await rows("select id, role from public.profiles order by created_at");
    expect(profiles.find((p) => p.id === adminId)?.role).toBe("admin");
    expect(profiles.find((p) => p.id === staffId)?.role).toBe("empleado");
  });

  it("quien se registra solo (sin confirmar, por teléfono o anónimo) queda inactivo y sin acceso", async () => {
    const cases = [
      "insert into auth.users (email, email_confirmed_at) values ('auto@elmate.test', null) returning id",
      "insert into auth.users (email, raw_app_meta_data) values ('tel@elmate.test', '{\"provider\":\"phone\"}') returning id",
      "insert into auth.users (email, is_anonymous) values ('anon@elmate.test', true) returning id",
    ];
    for (const sql of cases) {
      const [u] = await rows(sql);
      const [p] = await rows("select role, active from public.profiles where id = $1", [u.id]);
      expect(p.active, sql).toBe(false);
      const visible = await as(u.id, () => rows("select id from public.products"));
      expect(visible).toHaveLength(0);
      await expect(as(u.id, () => rows("select public.open_cash_session($1, 0)", [registerId]))).rejects.toThrow(/Permiso denegado/);
    }
  });

  it("el usuario creado por el admin (email confirmado) entra activo", async () => {
    const [p] = await rows("select active from public.profiles where id = $1", [staffId]);
    expect(p.active).toBe(true);
  });

  it("un empleado no puede ascenderse a admin", async () => {
    await as(staffId, () => db.query("update public.profiles set role = 'admin' where id = $1", [staffId]));
    const [p] = await rows("select role from public.profiles where id = $1", [staffId]);
    expect(p.role).toBe("empleado"); // RLS filtra la fila: 0 filas actualizadas, sin error
  });

  it("un usuario inactivo pierde el acceso", async () => {
    const [u] = await rows("insert into auth.users (email) values ('baja@elmate.test') returning id");
    await rows("update public.profiles set active = false where id = $1", [u.id]);
    const visible = await as(u.id, () => rows("select id from public.products"));
    expect(visible).toHaveLength(0);
    await expect(as(u.id, () => rows("select public.open_cash_session($1, 0)", [registerId]))).rejects.toThrow(/Permiso denegado/);
  });
});

describe("catálogo y stock", () => {
  let productId: string;

  it("el admin crea un producto con variantes, costo y stock inicial", async () => {
    productId = await saveProduct(adminId, mate);
    const v = await variantBySku("MATE-NEG-G");
    expect(v.stock).toBe(5);
    expect(Number(v.price)).toBe(10000);

    const moves = await rows("select type, quantity::float, stock_after::float, reason from public.stock_movements where variant_id = $1", [v.id]);
    expect(moves).toEqual([{ type: "ingreso", quantity: 5, stock_after: 5, reason: "Stock inicial" }]);

    const costs = await as(adminId, () => rows("select cost from public.variant_costs where variant_id = $1", [v.id]));
    expect(Number(costs[0].cost)).toBe(6000);
  });

  it("el empleado ve el catálogo pero no los costos", async () => {
    const variants = await as(staffId, () => rows("select sku from public.product_variants"));
    expect(variants).toHaveLength(2);
    expect(await as(staffId, () => rows("select * from public.variant_costs"))).toHaveLength(0);
    expect(await as(staffId, () => rows("select * from public.sale_item_costs"))).toHaveLength(0);
  });

  it("el empleado no puede crear productos ni tocar el stock", async () => {
    await expect(saveProduct(staffId, { ...mate, slug: "otro" })).rejects.toThrow(/Permiso denegado/);
    const v = await variantBySku("MATE-NEG-G");
    await expect(as(staffId, () => rows("select public.adjust_stock($1, 10, 'x')", [v.id]))).rejects.toThrow(/Permiso denegado/);
    await expect(as(staffId, () => rows("select public.register_stock_in($1, 10)", [v.id]))).rejects.toThrow(/Permiso denegado/);
    await expect(as(staffId, () => db.query("update public.product_variants set stock = 999 where id = $1", [v.id]))).rejects.toThrow(/permission denied/);
    await expect(as(adminId, () => db.query("update public.product_variants set stock = 999 where id = $1", [v.id]))).rejects.toThrow(/permission denied/);
    await expect(as(adminId, () => db.query("insert into public.stock_movements (variant_id, type, quantity) values ($1, 'ingreso', 1)", [v.id]))).rejects.toThrow(/permission denied/);
    expect((await variantBySku("MATE-NEG-G")).stock).toBe(5);
  });

  it("el ingreso suma stock y actualiza el costo; el ajuste exige motivo", async () => {
    const v = await variantBySku("MATE-NEG-G");
    await as(adminId, () => rows("select public.register_stock_in($1, 10, 6500, 'Compra proveedor')", [v.id]));
    expect((await variantBySku("MATE-NEG-G")).stock).toBe(15);
    const [c] = await as(adminId, () => rows("select cost from public.variant_costs where variant_id = $1", [v.id]));
    expect(Number(c.cost)).toBe(6500);

    await expect(as(adminId, () => rows("select public.adjust_stock($1, -1, '  ')", [v.id]))).rejects.toThrow();
    await as(adminId, () => rows("select public.adjust_stock($1, -2, 'Rotura')", [v.id]));
    expect((await variantBySku("MATE-NEG-G")).stock).toBe(13);
  });

  it("no deja el stock en negativo", async () => {
    const v = await variantBySku("MATE-MAR-C");
    await expect(as(adminId, () => rows("select public.adjust_stock($1, -50, 'Error')", [v.id]))).rejects.toThrow(/Stock insuficiente/);
    expect((await variantBySku("MATE-MAR-C")).stock).toBe(3);
  });

  it("los movimientos son inmutables", async () => {
    await expect(db.query("update public.stock_movements set quantity = 1 where id = (select min(id) from public.stock_movements)")).rejects.toThrow(/no se pueden modificar/);
    await expect(db.query("delete from public.stock_movements")).rejects.toThrow(/no se pueden modificar/);
  });

  it("marca bajo stock según el mínimo", async () => {
    const v = await variantBySku("MATE-MAR-C"); // stock 3, mínimo 1
    expect(v.low_stock).toBe(false);
    await as(adminId, () => rows("select public.adjust_stock($1, -2, 'Conteo')", [v.id]));
    expect((await variantBySku("MATE-MAR-C")).low_stock).toBe(true);
    await as(adminId, () => rows("select public.adjust_stock($1, 2, 'Conteo')", [v.id]));
  });

  it("editar el producto desactiva las variantes que ya no vienen y no pisa el stock", async () => {
    const neg = await variantBySku("MATE-NEG-G");
    const edited = {
      ...mate,
      id: productId,
      variants: [{ id: neg.id, sku: "mate-neg-g", attributes: { Color: "Negro", Tamaño: "Grande" }, price: 11000, min_stock: 2 }],
    };
    await saveProduct(adminId, edited);
    const after = await variantBySku("MATE-NEG-G");
    expect(Number(after.price)).toBe(11000);
    expect(after.stock).toBe(13);
    expect((await variantBySku("MATE-MAR-C")).active).toBe(false);
    // el costo no se tocó porque no vino en el payload
    const [c] = await as(adminId, () => rows("select cost from public.variant_costs where variant_id = $1", [neg.id]));
    expect(Number(c.cost)).toBe(6500);
  });

  it("rechaza SKU duplicado y variantes repetidas", async () => {
    await expect(saveProduct(adminId, { ...mate, slug: "copia" })).rejects.toThrow(/duplicate key|unique/i);
    await expect(
      saveProduct(adminId, {
        name: "Bombilla", slug: "bombilla", option_names: ["Material"],
        variants: [
          { sku: "bomb-1", attributes: { Material: "Acero" }, price: 1 },
          { sku: "bomb-2", attributes: { Material: "Acero" }, price: 1 },
        ],
      }),
    ).rejects.toThrow(/duplicate key|unique/i);
    expect(await rows("select 1 from public.products where slug = 'bombilla'")).toHaveLength(0); // rollback completo
  });

  it("solo puede haber un producto destacado", async () => {
    const other = await saveProduct(adminId, {
      name: "Termo Stanley", slug: "termo-stanley", variants: [{ sku: "termo-1", price: 50000, initial_stock: 4 }],
    });
    await as(adminId, () => rows("select public.set_featured_product($1)", [productId]));
    await as(adminId, () => rows("select public.set_featured_product($1)", [other]));
    const featured = await rows("select slug from public.products where is_featured");
    expect(featured).toEqual([{ slug: "termo-stanley" }]);
    await as(adminId, () => rows("select public.set_featured_product(null)"));
    expect(await rows("select 1 from public.products where is_featured")).toHaveLength(0);
  });
});

describe("web pública (anon)", () => {
  it("ve productos visibles sin costos ni stock exacto", async () => {
    const products = await as("anon", () => rows("select * from public.public_products order by name"));
    expect(products.map((p) => p.slug)).toContain("mate-imperial");
    expect(Object.keys(products[0])).not.toContain("stock");
    const variants = await as("anon", () => rows("select * from public.public_variants"));
    expect(Object.keys(variants[0])).not.toContain("stock");
    expect(Object.keys(variants[0])).not.toContain("cost");
    expect(variants.every((v) => typeof v.in_stock === "boolean")).toBe(true);
  });

  it("no ve productos ocultos", async () => {
    await rows("update public.products set is_visible = false where slug = 'termo-stanley'");
    const slugs = (await as("anon", () => rows("select slug from public.public_products"))).map((p) => p.slug);
    expect(slugs).not.toContain("termo-stanley");
    await rows("update public.products set is_visible = true where slug = 'termo-stanley'");
  });

  it("no accede a las tablas ni puede escribir a través de las vistas", async () => {
    await expect(as("anon", () => rows("select * from public.product_variants"))).rejects.toThrow(/permission denied/);
    await expect(as("anon", () => rows("select * from public.variant_costs"))).rejects.toThrow(/permission denied/);
    await expect(as("anon", () => rows("select * from public.sales"))).rejects.toThrow(/permission denied/);
    await expect(as("anon", () => rows("insert into public.public_categories (name, slug) values ('Hack', 'hack')"))).rejects.toThrow(/permission denied/);
    await expect(as("anon", () => rows("select public.create_sale(gen_random_uuid(), gen_random_uuid(), '[]')"))).rejects.toThrow(/permission denied/);
  });
});

describe("caja y ventas", () => {
  let sessionId: string;
  let negId: string;

  it("abre la caja y no permite una segunda abierta", async () => {
    sessionId = await openCash(staffId, 1000);
    await expect(openCash(adminId)).rejects.toThrow(/ya está abierta/);
  });

  it("vende con el precio de lista, descuenta stock y congela el costo", async () => {
    negId = (await variantBySku("MATE-NEG-G")).id; // stock 13, precio 11000, costo 6500
    const sale = await sell(staffId, sessionId, "Crédito 6 cuotas", [{ variant_id: negId, quantity: 2 }]);
    expect(Number(sale.subtotal)).toBe(22000);
    expect(Number(sale.total)).toBe(22000); // 6 cuotas = precio de lista
    expect(sale.status).toBe("pagada");
    expect(sale.payment_method_name).toBe("Crédito 6 cuotas");
    expect(sale.payment_is_cash).toBe(false);
    expect(Number(sale.ticket_number)).toBeGreaterThan(0);
    expect((await variantBySku("MATE-NEG-G")).stock).toBe(11);

    const items = await as(staffId, () =>
      rows("select product_name, variant_label, quantity::float, unit_price from public.sale_items where sale_id = $1", [sale.id]),
    );
    expect(items).toEqual([{ product_name: "Mate Imperial", variant_label: "Negro / Grande", quantity: 2, unit_price: "11000.00" }]);

    const costs = await as(adminId, () => rows("select unit_cost from public.sale_item_costs"));
    expect(Number(costs[0].unit_cost)).toBe(6500);

    // el costo congelado no cambia aunque cambie el costo actual
    await as(adminId, () => rows("select public.register_stock_in($1, 1, 9999, 'Compra cara')", [negId]));
    expect(Number((await as(adminId, () => rows("select unit_cost from public.sale_item_costs")))[0].unit_cost)).toBe(6500);
  });

  it("cada forma de pago aplica su ajuste sobre el total, después del descuento manual", async () => {
    // Efectivo -20 %: (11000 - 1000) * 0,8
    const cash = await sell(staffId, sessionId, "Efectivo", [{ variant_id: negId, quantity: 1 }], 1000);
    expect(Number(cash.adjustment_pct)).toBe(-20);
    expect(Number(cash.adjustment_amount)).toBe(-2000);
    expect(Number(cash.total)).toBe(8000);
    expect(cash.payment_is_cash).toBe(true);

    // 3 cuotas -10 %
    const card = await sell(staffId, sessionId, "Crédito 3 cuotas", [{ variant_id: negId, quantity: 1 }]);
    expect(Number(card.total)).toBe(9900);

    // el ajuste se configura por forma de pago
    await rows("update public.payment_methods set adjustment_pct = 10 where name = 'Crédito 6 cuotas'");
    const surcharge = await sell(staffId, sessionId, "Crédito 6 cuotas", [{ variant_id: negId, quantity: 1 }]);
    expect(Number(surcharge.total)).toBe(12100);
    await rows("update public.payment_methods set adjustment_pct = 0 where name = 'Crédito 6 cuotas'");
  });

  it("descuentos por producto (en % o en $) y general en %, antes del ajuste de la forma de pago", async () => {
    // 2 × 11000 con 10 % → 19800; 1 × 11000 con $1000 → 10000; subtotal 29800
    const sale = await sell(
      staffId, sessionId, "Crédito 6 cuotas",
      [
        { variant_id: negId, quantity: 2, discount_pct: 10 },
        { variant_id: negId, quantity: 1, discount_amount: 1000 },
      ],
      5, true, // 5 % general → −1490
    );
    expect(Number(sale.subtotal)).toBe(29800);
    expect(Number(sale.discount_pct)).toBe(5);
    expect(Number(sale.discount_amount)).toBe(1490);
    expect(Number(sale.total)).toBe(28310);
    const lines = await rows("select discount_pct::float, discount_amount::float, line_total::float from public.sale_items where sale_id = $1 order by line_total desc", [sale.id]);
    expect(lines).toEqual([
      { discount_pct: 10, discount_amount: 2200, line_total: 19800 },
      { discount_pct: null, discount_amount: 1000, line_total: 10000 },
    ]);
    const [log] = await as(staffId, () => rows("select discount_pct::float from public.sales_log where id = $1", [sale.id]));
    expect(log.discount_pct).toBe(5);
    await as(adminId, () => rows("select public.void_sale($1, 'Prueba de descuentos')", [sale.id]));
  });

  it("valida los descuentos", async () => {
    const one = (extra: Row) => [{ variant_id: negId, quantity: 1, ...extra }];
    await expect(sell(staffId, sessionId, "Efectivo", one({ discount_pct: 150 }))).rejects.toThrow(/entre 0 y 100/);
    await expect(sell(staffId, sessionId, "Efectivo", one({ discount_amount: 99999 }))).rejects.toThrow(/mayor al importe/);
    await expect(sell(staffId, sessionId, "Efectivo", one({ discount_pct: 10, discount_amount: 100 }))).rejects.toThrow(/no los dos/);
    await expect(sell(staffId, sessionId, "Efectivo", one({}), 120, true)).rejects.toThrow(/entre 0 y 100/);
  });

  it("no acepta formas de pago inactivas o inexistentes", async () => {
    await rows("update public.payment_methods set active = false where name = 'QR / Mercado Pago'");
    await expect(sell(staffId, sessionId, "QR / Mercado Pago", [{ variant_id: negId, quantity: 1 }])).rejects.toThrow(/forma de pago/);
    await rows("update public.payment_methods set active = true where name = 'QR / Mercado Pago'");
    await expect(
      as(staffId, () => rows("select public.create_sale($1, gen_random_uuid(), $2::jsonb)", [sessionId, JSON.stringify([{ variant_id: negId, quantity: 1 }])])),
    ).rejects.toThrow(/forma de pago/);
  });

  it("solo el admin edita las formas de pago; la web las ve sin datos internos", async () => {
    await expect(as(staffId, () => rows("update public.payment_methods set adjustment_pct = -50 returning id"))).resolves.toHaveLength(0);
    const publicMethods = await as("anon", () => rows("select * from public.public_payment_methods order by sort_order"));
    expect(publicMethods.map((m) => m.name)[0]).toBe("Efectivo");
    expect(Object.keys(publicMethods[0]).sort()).toEqual(["adjustment_pct", "is_cash", "name", "sort_order"]);
    await expect(as("anon", () => rows("select * from public.payment_methods"))).rejects.toThrow(/permission denied/);
  });

  it("discrimina IVA solo si está configurado", async () => {
    await rows("update public.store_settings set show_vat = true, vat_rate = 21");
    const sale = await sell(staffId, sessionId, "Crédito 6 cuotas", [{ variant_id: negId, quantity: 1 }]);
    expect(Number(sale.total)).toBe(11000);
    expect(Number(sale.net_amount)).toBe(9090.91);
    expect(Number(sale.vat_amount)).toBeCloseTo(1909.09, 2);
    await rows("update public.store_settings set show_vat = false");
  });

  it("si falta stock, la venta falla entera y no deja nada a medias", async () => {
    const termo = await variantBySku("TERMO-1"); // stock 4
    const before = (await rows("select count(*)::int as n from public.sales"))[0].n;
    await expect(
      sell(staffId, sessionId, "Efectivo", [
        { variant_id: negId, quantity: 1 },
        { variant_id: termo.id, quantity: 5 },
      ]),
    ).rejects.toThrow(/Stock insuficiente/);
    expect((await rows("select count(*)::int as n from public.sales"))[0].n).toBe(before);
    expect((await variantBySku("TERMO-1")).stock).toBe(4);
  });

  it("valida cantidades, descuento, productos inactivos y caja cerrada", async () => {
    const item = (q: number) => [{ variant_id: negId, quantity: q }];
    await expect(sell(staffId, sessionId, "Efectivo", item(0))).rejects.toThrow(/Cantidad inválida/);
    await expect(sell(staffId, sessionId, "Efectivo", item(1), 999999)).rejects.toThrow(/descuento/);
    await expect(sell(staffId, sessionId, "Efectivo", [])).rejects.toThrow(/no tiene productos/);
    // un producto por unidad no se vende con decimales
    await expect(sell(staffId, sessionId, "Efectivo", item(1.5))).rejects.toThrow(/por unidad/);
    const inactive = await variantBySku("MATE-MAR-C");
    await expect(sell(staffId, sessionId, "Efectivo", [{ variant_id: inactive.id, quantity: 1 }])).rejects.toThrow(/ya no está disponible/);
  });

  it("vende por kg con decimales (granel)", async () => {
    await saveProduct(adminId, {
      name: "Yerba a granel Ajedrez despalada", slug: "granel-ajedrez", unit: "kg",
      variants: [{ sku: "GRANEL-AJ", price: 12000, cost: 6000, min_stock: 1, initial_stock: 5 }],
    });
    const v = await variantBySku("GRANEL-AJ");
    const sale = await sell(staffId, sessionId, "Crédito 6 cuotas", [{ variant_id: v.id, quantity: 0.25 }]);
    expect(Number(sale.total)).toBe(3000); // 12000 por kg × 0,25 kg
    expect((await variantBySku("GRANEL-AJ")).stock).toBe(4.75);
    const [pp] = await as("anon", () => rows("select unit from public.public_products where slug = 'granel-ajedrez'"));
    expect(pp.unit).toBe("kg");
  });

  it("los productos sin control de stock (grabados) se venden sin mover inventario", async () => {
    await saveProduct(adminId, {
      name: "Grabado en media virola", slug: "grabado-media-virola", track_stock: false,
      variants: [{ sku: "GRA-001", price: 8000, cost: 4000 }],
    });
    const v = await variantBySku("GRA-001");
    const sale = await sell(staffId, sessionId, "Crédito 6 cuotas", [{ variant_id: v.id, quantity: 2 }]);
    expect(Number(sale.total)).toBe(16000);
    expect(await rows("select 1 from public.stock_movements where variant_id = $1", [v.id])).toHaveLength(0);
    await expect(as(adminId, () => rows("select public.register_stock_in($1, 5)", [v.id]))).rejects.toThrow(/no lleva control de stock/);

    const [pp] = await as("anon", () => rows("select in_stock from public.public_products where slug = 'grabado-media-virola'"));
    expect(pp.in_stock).toBe(true); // siempre disponible en la web
    const [ov] = await as(adminId, () => rows("select low_stock, track_stock from public.stock_overview where sku = 'GRA-001'"));
    expect(ov).toEqual({ low_stock: false, track_stock: false });

    // anularla no intenta devolver stock
    await as(adminId, () => rows("select public.void_sale($1, 'Prueba')", [sale.id]));
  });

  it("solo el admin anula ventas y el stock vuelve", async () => {
    const [sale] = await rows("select id from public.sales where payment_method_name = 'Crédito 6 cuotas' order by ticket_number limit 1");
    const stockBefore = (await variantBySku("MATE-NEG-G")).stock;
    await expect(as(staffId, () => rows("select public.void_sale($1, 'x')", [sale.id]))).rejects.toThrow(/Permiso denegado/);
    await expect(as(adminId, () => rows("select public.void_sale($1, '')", [sale.id]))).rejects.toThrow(/motivo/);
    await as(adminId, () => rows("select public.void_sale($1, 'Error de carga')", [sale.id]));

    const [after] = await rows("select status, void_reason from public.sales where id = $1", [sale.id]);
    expect(after).toEqual({ status: "anulada", void_reason: "Error de carga" });
    expect((await variantBySku("MATE-NEG-G")).stock).toBe(stockBefore + 2);
    await expect(as(adminId, () => rows("select public.void_sale($1, 'otra vez')", [sale.id]))).rejects.toThrow(/ya está anulada/);
  });

  it("el arqueo suma ventas en efectivo y movimientos, sin contar anuladas", async () => {
    await as(staffId, () => rows("select public.add_cash_movement($1, 'ingreso', 500, 'Cambio')", [sessionId]));
    await as(staffId, () => rows("select public.add_cash_movement($1, 'egreso', 200, 'Retiro')", [sessionId]));
    await expect(as(staffId, () => rows("select public.add_cash_movement($1, 'egreso', 0, 'x')", [sessionId]))).rejects.toThrow();

    const [s] = await as(staffId, () => rows("select * from public.cash_session_summary where session_id = $1", [sessionId]));
    // en efectivo solo hubo una venta de 8000
    expect(Number(s.cash_sales)).toBe(8000);
    expect(Number(s.expected_cash)).toBe(1000 + 8000 + 500 - 200);
    // 3 cuotas 9900 + 6 cuotas 12100 + 11000 (IVA) + granel 3000 (la de 22000 y el grabado se anularon)
    expect(Number(s.other_sales)).toBe(9900 + 12100 + 11000 + 3000);

    const byMethod = await as(staffId, () =>
      rows("select payment_method_name, sales_count, total::float from public.cash_session_by_method where session_id = $1 order by payment_method_name", [sessionId]),
    );
    expect(byMethod).toEqual([
      { payment_method_name: "Crédito 3 cuotas", sales_count: 1, total: 9900 },
      { payment_method_name: "Crédito 6 cuotas", sales_count: 3, total: 26100 },
      { payment_method_name: "Efectivo", sales_count: 1, total: 8000 },
    ]);
  });

  it("el historial de ventas muestra vendedor y productos", async () => {
    const log = await as(staffId, () => rows("select seller_name, item_count, summary, status from public.sales_log order by ticket_number"));
    expect(log[0]).toMatchObject({ seller_name: "caja", item_count: 1, summary: "Mate Imperial (Negro / Grande)", status: "anulada" });
  });

  it("cierra la caja con diferencia y no admite más ventas", async () => {
    await as(staffId, () => rows("select public.close_cash_session($1, 9250, 1000, 'Faltan 50')", [sessionId]));
    const [s] = await rows("select status, expected_cash, counted_cash, difference, cash_left from public.cash_sessions where id = $1", [sessionId]);
    expect(s.status).toBe("cerrada");
    expect(Number(s.expected_cash)).toBe(9300);
    expect(Number(s.difference)).toBe(-50);
    expect(Number(s.cash_left)).toBe(1000);

    await expect(sell(staffId, sessionId, "Efectivo", [{ variant_id: negId, quantity: 1 }])).rejects.toThrow(/no está abierta/);
    await expect(as(staffId, () => rows("select public.close_cash_session($1, 0)", [sessionId]))).rejects.toThrow(/no está abierta/);
    await expect(as(staffId, () => rows("select public.add_cash_movement($1, 'ingreso', 1, 'x')", [sessionId]))).rejects.toThrow(/no está abierta/);

    // y se puede abrir una nueva
    await openCash(adminId, 1000);
  });

  it("no deja dejar en caja más de lo contado", async () => {
    const id = (await rows("select id from public.cash_sessions where status = 'abierta'"))[0].id;
    await expect(as(adminId, () => rows("select public.close_cash_session($1, 100, 500)", [id]))).rejects.toThrow(/no puede superar/);
  });

  it("ingresos y ganancia por mes: el admin ve todo, el empleado no ve costos ni el historial", async () => {
    const income = await as(adminId, () => rows("select payment_method_name, total::float from public.income_by_month order by payment_method_name"));
    expect(income.find((r) => r.payment_method_name === "Efectivo")?.total).toBe(8000);

    const [profit] = await as(adminId, () => rows("select revenue::float, cost::float from public.profit_by_month"));
    expect(profit.revenue).toBe(8000 + 9900 + 12100 + 11000 + 3000);
    // costo congelado al vender: el mate se vendió 4 veces después del ingreso a 9999; granel 6000 × 0,25 kg
    expect(profit.cost).toBe(9999 * 4 + 1500);
    const [staffProfit] = await as(staffId, () => rows("select cost from public.profit_by_month"));
    expect(staffProfit.cost).toBeNull();

    await rows("insert into public.income_history (month, cash_amount, other_amount) values ('2026-01-01', 2789660, 4060531)");
    expect(await as(adminId, () => rows("select * from public.income_history"))).toHaveLength(1);
    expect(await as(staffId, () => rows("select * from public.income_history"))).toHaveLength(0);
    await expect(rows("insert into public.income_history (month) values ('2026-02-15')")).rejects.toThrow(/check/i);
  });
});

describe("panel de stock", () => {
  it("genera el SKU cuando se deja vacío y lo conserva al editar", async () => {
    const id = await saveProduct(adminId, {
      name: "Yerba Suave 1kg", slug: "yerba-suave", variants: [{ sku: "", price: 5000 }, { sku: "  ", attributes: { Sabor: "Menta" }, price: 5200 }],
    });
    const skus = (await rows("select sku from public.product_variants where product_id = $1 order by sku", [id])).map((r) => r.sku);
    expect(skus).toHaveLength(2);
    expect(skus.every((s) => /^EM-\d{5}$/.test(s))).toBe(true);

    const [first] = await rows("select id, sku, attributes from public.product_variants where product_id = $1 order by sku limit 1", [id]);
    await saveProduct(adminId, { id, name: "Yerba Suave 1kg", slug: "yerba-suave", variants: [{ id: first.id, sku: "", attributes: first.attributes, price: 5100 }] });
    expect((await rows("select sku from public.product_variants where id = $1", [first.id]))[0].sku).toBe(first.sku);
  });

  it("el recuento fija el stock real, registra la diferencia y solo lo hace el admin", async () => {
    const v = await variantBySku("TERMO-1"); // stock 4
    const [r] = await as(adminId, () => rows("select public.count_stock($1, 7, 'Apareció una caja')::float as delta", [v.id]));
    expect(r.delta).toBe(3);
    expect((await variantBySku("TERMO-1")).stock).toBe(7);
    const [m] = await rows("select type, quantity::float, reason from public.stock_movements where variant_id = $1 order by id desc limit 1", [v.id]);
    expect(m).toEqual({ type: "ajuste", quantity: 3, reason: "Recuento (había 4): Apareció una caja" });

    // mismo valor: no genera movimiento
    const before = (await rows("select count(*)::int n from public.stock_movements"))[0].n;
    const [same] = await as(adminId, () => rows("select public.count_stock($1, 7)::float as delta", [v.id]));
    expect(same.delta).toBe(0);
    expect((await rows("select count(*)::int n from public.stock_movements"))[0].n).toBe(before);

    await as(adminId, () => rows("select public.count_stock($1, 0)", [v.id])); // bajar a cero es válido
    expect((await variantBySku("TERMO-1")).stock).toBe(0);
    await expect(as(adminId, () => rows("select public.count_stock($1, -1)", [v.id]))).rejects.toThrow(/negativo/);
    await expect(as(staffId, () => rows("select public.count_stock($1, 5)", [v.id]))).rejects.toThrow(/Permiso denegado/);
    await as(adminId, () => rows("select public.count_stock($1, 4)", [v.id])); // deja el dato como estaba
  });

  it("stock_overview: el admin ve el costo y el empleado no", async () => {
    const asAdmin = await as(adminId, () => rows("select cost, variant_label, product_name from public.stock_overview where sku = 'MATE-NEG-G'"));
    expect(Number(asAdmin[0].cost)).toBe(9999);
    expect(asAdmin[0].variant_label).toBe("Negro / Grande");

    const asStaff = await as(staffId, () => rows("select cost, price from public.stock_overview where sku = 'MATE-NEG-G'"));
    expect(asStaff).toHaveLength(1);
    expect(asStaff[0].cost).toBeNull();
    expect(Number(asStaff[0].price)).toBe(11000);
  });

  it("stock_overview oculta productos archivados y anon no accede", async () => {
    await rows("update public.products set archived_at = now() where slug = 'yerba-suave'");
    expect(await as(adminId, () => rows("select 1 from public.stock_overview where product_name = 'Yerba Suave 1kg'"))).toHaveLength(0);
    await expect(as("anon", () => rows("select * from public.stock_overview"))).rejects.toThrow(/permission denied/);
    await expect(as("anon", () => rows("select * from public.stock_movement_log"))).rejects.toThrow(/permission denied/);
  });

  it("el historial muestra tipo, saldo, motivo, usuario y ticket", async () => {
    const log = await as(staffId, () =>
      rows("select type, quantity::float, stock_after::float, reason, created_by_name, ticket_number from public.stock_movement_log where sku = 'MATE-NEG-G' order by id"),
    );
    const types = log.map((m) => m.type);
    expect(types).toEqual(expect.arrayContaining(["ingreso", "ajuste", "venta", "anulacion"]));
    // saldo coherente: cada movimiento deja stock_after = anterior + cantidad
    for (let i = 1; i < log.length; i++) expect(log[i].stock_after).toBe(log[i - 1].stock_after + log[i].quantity);
    const sale = log.find((m) => m.type === "venta");
    expect(sale?.created_by_name).toBe("caja"); // el empleado ve nombres de otros usuarios
    expect(Number(sale?.ticket_number)).toBeGreaterThan(0);
    expect(log.find((m) => m.type === "ajuste")?.reason).toBe("Rotura");
  });
});

describe("web pública: ofertas, categorías y más vendidos", () => {
  it("el precio anterior tiene que ser mayor al precio", async () => {
    await expect(
      saveProduct(adminId, { name: "Mate mal", slug: "mate-mal", variants: [{ sku: "MAL-1", price: 1000, compare_at_price: 900 }] }),
    ).rejects.toThrow(/check|compare_at_price/i);
  });

  it("la tarjeta muestra la variante más barata con su precio anterior y % de descuento", async () => {
    const [cat] = await rows("insert into public.categories (name, slug) values ('Termos', 'termos') returning id");
    await saveProduct(adminId, {
      name: "Termo Oferta",
      slug: "termo-oferta",
      category_id: cat.id,
      option_names: ["Color"],
      variants: [
        { sku: "TO-VERDE", attributes: { Color: "Verde" }, price: 50000, compare_at_price: 60000, initial_stock: 3 },
        { sku: "TO-NEGRO", attributes: { Color: "Negro" }, price: 55000 },
      ],
    });
    const [p] = await as("anon", () => rows("select * from public.public_products where slug = 'termo-oferta'"));
    expect(Number(p.price)).toBe(50000);
    expect(Number(p.compare_at_price)).toBe(60000);
    expect(p.discount_pct).toBe(17);
    expect(p.variant_count).toBe(2);
    expect(p.has_price_range).toBe(true); // 50.000 y 55.000
    expect(p.in_stock).toBe(true);
    expect(p.category_slug).toBe("termos");

    const variants = await as("anon", () => rows("select label, in_stock from public.public_variants where product_id = $1 order by label", [p.id]));
    expect(variants).toEqual([
      { label: "Negro", in_stock: false },
      { label: "Verde", in_stock: true },
    ]);
  });

  it("las categorías cuentan solo productos visibles", async () => {
    const count = async () =>
      (await as("anon", () => rows("select product_count from public.public_categories where slug = 'termos'")))[0].product_count;
    expect(await count()).toBe(1);
    await rows("update public.products set is_visible = false where slug = 'termo-oferta'");
    expect(await count()).toBe(0);
    await rows("update public.products set is_visible = true where slug = 'termo-oferta'");
  });

  it("los más vendidos salen de ventas pagadas, sin exponer cantidades", async () => {
    const best = await as("anon", () => rows("select * from public.public_best_sellers"));
    expect(Object.keys(best[0]).sort()).toEqual(["product_id", "rank"]);
    const [mate] = await rows("select id from public.products where slug = 'mate-imperial'");
    expect(best.find((b) => b.rank === 1)?.product_id).toBe(mate.id);
    // anon no puede leer las ventas de las que sale el ranking
    await expect(as("anon", () => rows("select * from public.sale_items"))).rejects.toThrow(/permission denied/);
  });
});

describe("lista de precios del local", () => {
  it("guarda marca, unidad y % de ganancia; la ganancia es solo para el admin", async () => {
    const id = await saveProduct(adminId, {
      name: "Yerba Canarias 1 kg", slug: "canarias-1kg", brand: "Canarias",
      variants: [{ sku: "YER-032", price: 21230, cost: 8492, margin_pct: 50 }],
    });
    const [p] = await rows("select brand, unit, track_stock from public.products where id = $1", [id]);
    expect(p).toEqual({ brand: "Canarias", unit: "unidad", track_stock: true });
    const v = await variantBySku("YER-032");
    const [c] = await as(adminId, () => rows("select cost::float, margin_pct::float from public.variant_costs where variant_id = $1", [v.id]));
    expect(c).toEqual({ cost: 8492, margin_pct: 50 });
    const [ov] = await as(staffId, () => rows("select brand, margin_pct, cost from public.stock_overview where sku = 'YER-032'"));
    expect(ov).toEqual({ brand: "Canarias", margin_pct: null, cost: null });
    await expect(
      saveProduct(adminId, { name: "Mal", slug: "mal", variants: [{ sku: "MAL-0", price: 1, margin_pct: 100 }] }),
    ).rejects.toThrow(/check/i);
  });

  it("el stock por kg acepta decimales en ingresos, ajustes y recuentos", async () => {
    const v = await variantBySku("GRANEL-AJ"); // 4,75 kg
    await as(adminId, () => rows("select public.register_stock_in($1, 2.5)", [v.id]));
    await as(adminId, () => rows("select public.adjust_stock($1, -0.125, 'Merma')", [v.id]));
    expect((await variantBySku("GRANEL-AJ")).stock).toBe(7.125);
    await as(adminId, () => rows("select public.count_stock($1, 7)", [v.id]));
    const [m] = await rows("select reason from public.stock_movements where variant_id = $1 order by id desc limit 1", [v.id]);
    expect(m.reason).toBe("Recuento (había 7.125)");
    // por unidad no
    const mate = await variantBySku("MATE-NEG-G");
    await expect(as(adminId, () => rows("select public.register_stock_in($1, 0.5)", [mate.id]))).rejects.toThrow(/por unidad/);
  });
});

describe("web pública sin precios en $0", () => {
  it("no publica variantes a $0 ni productos sin ningún precio", async () => {
    await saveProduct(adminId, {
      name: "Yerba sin precio", slug: "yerba-sin-precio",
      variants: [{ sku: "SIN-PRECIO", price: 0 }],
    });
    await saveProduct(adminId, {
      name: "Mate a medio cargar", slug: "mate-medio", option_names: ["Color"],
      variants: [
        { sku: "MEDIO-NEGRO", attributes: { Color: "Negro" }, price: 15000, initial_stock: 2 },
        { sku: "MEDIO-ROJO", attributes: { Color: "Rojo" }, price: 0 },
      ],
    });
    const slugs = (await as("anon", () => rows("select slug from public.public_products"))).map((r) => r.slug);
    expect(slugs).not.toContain("yerba-sin-precio");
    expect(slugs).toContain("mate-medio");

    const [medio] = await as("anon", () => rows("select price::float, variant_count, has_price_range from public.public_products where slug = 'mate-medio'"));
    expect(medio).toEqual({ price: 15000, variant_count: 1, has_price_range: false });
    const variants = await as("anon", () =>
      rows("select label from public.public_variants v join public.public_products p on p.id = v.product_id where p.slug = 'mate-medio'"),
    );
    expect(variants).toEqual([{ label: "Negro" }]);
    // en el panel siguen estando
    expect(await as(adminId, () => rows("select 1 from public.stock_overview where sku = 'SIN-PRECIO'"))).toHaveLength(1);
  });
});

describe("código automático (SKU) con códigos EM- cargados a mano", () => {
  it("salta los códigos que ya existen en vez de chocar", async () => {
    // Simula datos importados o migrados con códigos EM- por delante de la secuencia.
    const [{ next }] = await rows(
      "select case when is_called then last_value + 1 else last_value end as next from public.sku_seq",
    );
    const taken = [0, 1, 2].map((i) => `EM-${String(Number(next) + i).padStart(5, "0")}`);
    await saveProduct(adminId, {
      name: "Importado con EM", slug: "importado-con-em", option_names: ["Talle"],
      variants: taken.map((sku, i) => ({ sku, attributes: { Talle: String(i) }, price: 1000 })),
    });

    const id = await saveProduct(adminId, { name: "Nuevo sin código", slug: "nuevo-sin-codigo", variants: [{ sku: "", price: 2000 }] });
    const [v] = await rows("select sku from public.product_variants where product_id = $1", [id]);
    expect(v.sku).toMatch(/^EM-\d{5}$/);
    expect(taken).not.toContain(v.sku);
  });
});

describe("promociones: imagen de fondo de la card", () => {
  const save = (p: Record<string, unknown>) =>
    as(adminId, () => rows("select public.save_promotion($1::jsonb) as id", [JSON.stringify(p)]));
  const card = { name: "Día del Padre", slug: "dia-del-padre", show_card: true, items: [] };

  it("guarda la imagen, la publica en la vista y vacía vuelve a la de por defecto (null)", async () => {
    const [{ id }] = await save({ ...card, card_image: "https://cdn.example.com/fondo.webp" });
    const [pub] = await as("anon", () => rows("select card_image from public.public_promotions where slug = 'dia-del-padre'"));
    expect(pub.card_image).toBe("https://cdn.example.com/fondo.webp");

    await save({ ...card, id, card_image: "" });
    const [after] = await rows("select card_image from public.promotions where id = $1", [id]);
    expect(after.card_image).toBeNull();
  });

  it("rechaza algo que no es una URL http(s)", async () => {
    await expect(save({ ...card, slug: "promo-mala", card_image: "javascript:alert(1)" })).rejects.toThrow();
  });
});

describe("web pública: tope de cantidad por stock", () => {
  it("publica cuánto se puede sumar (entero, máx. 99) y null si no lleva stock", async () => {
    await saveProduct(adminId, {
      name: "Bombilla tope", slug: "bombilla-tope", option_names: ["Modelo"],
      variants: [
        { sku: "TOPE-POCO", attributes: { Modelo: "Pico" }, price: 5000, initial_stock: 3 },
        { sku: "TOPE-MUCHO", attributes: { Modelo: "Resorte" }, price: 5000, initial_stock: 250 },
        { sku: "TOPE-NADA", attributes: { Modelo: "Recta" }, price: 5000, initial_stock: 0 },
      ],
    });
    await saveProduct(adminId, { name: "Grabado tope", slug: "grabado-tope", track_stock: false, variants: [{ sku: "TOPE-GRAB", price: 3000 }] });

    const tope = async (slug: string) =>
      (await as("anon", () =>
        rows(
          "select v.label, v.max_quantity from public.public_variants v join public.public_products p on p.id = v.product_id where p.slug = $1 order by v.label",
          [slug],
        ),
      ));
    expect(await tope("bombilla-tope")).toEqual([
      { label: "Pico", max_quantity: 3 },
      { label: "Recta", max_quantity: 0 },
      { label: "Resorte", max_quantity: 99 },
    ]);
    expect(await tope("grabado-tope")).toEqual([{ label: "", max_quantity: null }]);
  });
});

describe("shop facets", () => {
  // Los productos de este bloque llevan "Facetado" en el nombre: las facetas se piden con q para no contar los de otros tests
  let categoryA: string;
  let categoryB: string;
  const facets = async (filters: Row) =>
    (await as("anon", () => rows("select public.shop_facets($1::jsonb) as f", [JSON.stringify({ q: "facetado", ...filters })])))[0].f;

  beforeAll(async () => {
    [{ id: categoryA }] = await rows("insert into public.categories (name, slug, sort_order) values ('Facetas A', 'facetas-a', 90) returning id");
    [{ id: categoryB }] = await rows("insert into public.categories (name, slug, sort_order) values ('Facetas B', 'facetas-b', 91) returning id");
    await saveProduct(adminId, {
      name: "Termo Facetado Uno", slug: "termo-facetado-uno", brand: "Waterdog", category_id: categoryA, option_names: ["Color"],
      variants: [
        { sku: "FAC-1-ROJO", attributes: { Color: "Rojo" }, price: 30000, initial_stock: 0 },
        { sku: "FAC-1-NEGRO", attributes: { Color: "Negro" }, price: 32000, initial_stock: 3 },
      ],
    });
    await saveProduct(adminId, {
      name: "Termo Facetado Dos", slug: "termo-facetado-dos", brand: "waterdog ", category_id: categoryB, option_names: ["Color"],
      variants: [{ sku: "FAC-2-ROJO", attributes: { Color: "rojo" }, price: 10000, initial_stock: 2 }],
    });
    await saveProduct(adminId, {
      name: "Mate Facetado", slug: "mate-facetado", brand: "El Mate", category_id: categoryB,
      variants: [{ sku: "FAC-3", price: 5000, initial_stock: 1 }],
    });
    await saveProduct(adminId, {
      name: "Bombilla Facetado", slug: "bombilla-facetado", category_id: categoryA,
      variants: [{ sku: "FAC-4", price: 2000, initial_stock: 1 }],
    });
  });

  it("web_key da lo mismo que slugify", async () => {
    for (const text of ["El Mate", "Tamaño", "  Rojo  ", "Waterdog", "Ñandú Café", "a--b__c", "Ça va? ¡Sí!"]) {
      const [r] = await rows("select public.web_key($1) as k", [text]);
      expect(r.k, text).toBe(slugify(text));
    }
  });

  it("public_products publica la clave de marca y las opciones (todas y con stock)", async () => {
    const [p] = await as("anon", () =>
      rows("select brand_key, option_tags, option_tags_in_stock from public.public_products where slug = 'termo-facetado-uno'"),
    );
    expect(p.brand_key).toBe("waterdog");
    expect([...p.option_tags].sort()).toEqual(["color:negro", "color:rojo"]);
    expect(p.option_tags_in_stock).toEqual(["color:negro"]);
  });

  it("cuenta cada faceta sin aplicar su propio filtro", async () => {
    const f = await facets({ brands: ["waterdog"] });
    expect(f.brands).toEqual([
      { value: "Waterdog", key: "waterdog", count: 2 },
      { value: "El Mate", key: "el-mate", count: 1 },
    ]);
    expect(f.categories).toEqual([
      { slug: "facetas-a", name: "Facetas A", count: 1 },
      { slug: "facetas-b", name: "Facetas B", count: 1 },
    ]);
    expect(f.options).toEqual([
      { name: "Color", key: "color", values: [{ value: "Negro", key: "negro", count: 1 }, { value: "Rojo", key: "rojo", count: 2 }].sort((a, b) => b.count - a.count) },
    ]);
  });

  it("no devuelve opciones en cero ni 'sin marca'", async () => {
    const f = await facets({ category: "facetas-a" });
    expect(f.brands).toEqual([{ value: "Waterdog", key: "waterdog", count: 1 }]);
    for (const list of [f.brands, f.categories, ...f.options.map((o: Row) => o.values)]) {
      for (const item of list) expect(item.count).toBeGreaterThan(0);
    }
  });

  it("el rango de precio no se achica con el propio filtro de precio", async () => {
    const all = await facets({});
    expect(all.price).toEqual({ min: 2000, max: 30000 });
    expect((await facets({ price_min: 9000 })).price).toEqual(all.price);
    expect((await facets({ price_min: 9000 })).brands).toEqual([{ value: "Waterdog", key: "waterdog", count: 2 }]);
  });

  it("con 'en stock' las opciones cuentan solo variantes disponibles", async () => {
    const f = await facets({ in_stock: true, options: { color: ["rojo"] } });
    expect(f.options[0].values).toEqual([
      { value: "Negro", key: "negro", count: 1 },
      { value: "Rojo", key: "rojo", count: 1 },
    ]);
    expect(f.brands).toEqual([{ value: "Waterdog", key: "waterdog", count: 1 }]);
    expect(f.in_stock).toBe(1);
  });

  it("filtra por ids (promo) y cuenta ofertas", async () => {
    const [{ id }] = await rows("select id from public.products where slug = 'mate-facetado'");
    const f = await facets({ ids: [id] });
    expect(f.brands).toEqual([{ value: "El Mate", key: "el-mate", count: 1 }]);
    expect(f.offers).toBe(0);
  });
});

describe("tienda: productos con foto primero", () => {
  it("public_products informa si el producto tiene foto", async () => {
    await saveProduct(adminId, { name: "Con foto orden", slug: "con-foto-orden", images: ["https://example.com/a.webp"], variants: [{ sku: "ORD-FOTO", price: 1000 }] });
    await saveProduct(adminId, { name: "Sin foto orden", slug: "sin-foto-orden", variants: [{ sku: "ORD-SIN", price: 1000 }] });
    const rowsBySlug = await as("anon", () =>
      rows("select slug, has_images from public.public_products where slug in ('con-foto-orden', 'sin-foto-orden') order by has_images desc, slug"),
    );
    expect(rowsBySlug).toEqual([
      { slug: "con-foto-orden", has_images: true },
      { slug: "sin-foto-orden", has_images: false },
    ]);
  });
});

describe("web editable desde Datos del local", () => {
  it("la vista pública trae los textos de la home y el video de la portada", async () => {
    await rows(`update public.store_settings set home_texts = '{"hero.text": "Texto del panel"}', hero_video = 'https://cdn.example.com/portada.mp4' where id = 1`);
    const [s] = await as("anon", () => rows("select home_texts, hero_video from public.public_store_info"));
    expect(s).toEqual({ home_texts: { "hero.text": "Texto del panel" }, hero_video: "https://cdn.example.com/portada.mp4" });
    await expect(rows("update public.store_settings set hero_video = 'javascript:alert(1)' where id = 1")).rejects.toThrow();
    await expect(rows("update public.store_settings set home_texts = '[]' where id = 1")).rejects.toThrow();
  });
});

describe("auditoría QA: NaN, caja, permisos, promos y unidades", () => {
  let sessionId: string;
  let grabadoId: string; // sin control de stock: así el NaN llegaba hasta la venta sin tocar el stock

  beforeAll(async () => {
    sessionId = (await rows("select id from public.cash_sessions where status = 'abierta'"))[0].id;
    await saveProduct(adminId, { name: "Grabado QA", slug: "grabado-qa", track_stock: false, variants: [{ sku: "QA-GRAB", price: 1000 }] });
    grabadoId = (await variantBySku("QA-GRAB")).id;
  });

  it("una venta con cantidad o descuento NaN se rechaza y no guarda nada", async () => {
    const count = async () => (await rows("select count(*)::int as n from public.sales"))[0].n;
    const before = await count();
    const item = (extra: Row) => [{ variant_id: grabadoId, quantity: 1, ...extra }];
    await expect(sell(staffId, sessionId, "Efectivo", item({ quantity: "NaN" }))).rejects.toThrow(/Cantidad inválida/);
    await expect(sell(staffId, sessionId, "Efectivo", item({ discount_amount: "NaN" }))).rejects.toThrow(/Descuento inválido/);
    await expect(sell(staffId, sessionId, "Efectivo", item({ discount_pct: "NaN" }))).rejects.toThrow(/Descuento inválido/);
    await expect(sell(staffId, sessionId, "Efectivo", item({}), "NaN" as unknown as number)).rejects.toThrow(/Descuento inválido/);
    expect(await count()).toBe(before);
    const [s] = await as(staffId, () => rows("select expected_cash::text from public.cash_session_summary where session_id = $1", [sessionId]));
    expect(s.expected_cash).not.toBe("NaN");
  });

  it("save_product rechaza precio, precio anterior, costo, ganancia y stock NaN", async () => {
    const variant = (extra: Row) => ({ name: "Mate NaN", slug: "mate-nan", variants: [{ sku: "QA-NAN", price: 1000, ...extra }] });
    await expect(saveProduct(adminId, variant({ price: "NaN" }))).rejects.toThrow(/Precio inválido/);
    await expect(saveProduct(adminId, variant({ compare_at_price: "NaN" }))).rejects.toThrow(/Precio anterior inválido/);
    await expect(saveProduct(adminId, variant({ cost: "NaN" }))).rejects.toThrow(/Costo inválido/);
    await expect(saveProduct(adminId, variant({ margin_pct: "NaN" }))).rejects.toThrow(/% de ganancia inválido/);
    await expect(saveProduct(adminId, variant({ min_stock: "NaN" }))).rejects.toThrow(/Stock mínimo inválido/);
    await expect(saveProduct(adminId, variant({ initial_stock: "NaN" }))).rejects.toThrow(/Stock inicial inválido/);
    expect(await rows("select 1 from public.products where slug = 'mate-nan'")).toHaveLength(0);
    expect(await as("anon", () => rows("select 1 from public.public_products where slug = 'mate-nan'"))).toHaveLength(0);
  });

  it("stock, caja y promociones rechazan cantidades y montos NaN", async () => {
    const v = await variantBySku("TERMO-1");
    const cases: [string, unknown[], RegExp][] = [
      ["select public.register_stock_in($1, 'NaN')", [v.id], /Cantidad inválida/],
      ["select public.register_stock_in($1, 1, 'NaN')", [v.id], /Costo inválido/],
      ["select public.adjust_stock($1, 'NaN', 'x')", [v.id], /Cantidad inválida/],
      ["select public.count_stock($1, 'NaN')", [v.id], /Cantidad inválida/],
      ["select public.open_cash_session($1, 'NaN')", [registerId], /Monto inválido/],
      ["select public.add_cash_movement($1, 'ingreso', 'NaN', 'x')", [sessionId], /Monto inválido/],
      ["select public.close_cash_session($1, 'NaN')", [sessionId], /Monto inválido/],
      ["select public.close_cash_session($1, 100, 'NaN')", [sessionId], /Monto inválido/],
      [
        "select public.save_promotion($1::jsonb)",
        [JSON.stringify({ name: "Promo NaN", slug: "promo-nan", items: [{ variant_id: v.id, promo_price: "NaN" }] })],
        /Precio de promoción inválido/,
      ],
    ];
    for (const [sql, params, message] of cases) {
      await expect(as(adminId, () => rows(sql, params)), sql).rejects.toThrow(message);
    }
    expect((await variantBySku("TERMO-1")).stock).toBe(v.stock);
    expect((await rows("select status from public.cash_sessions where id = $1", [sessionId]))[0].status).toBe("abierta");
  });

  it("la base rechaza NaN en toda columna numérica (montos y cantidades)", async () => {
    await expect(rows("update public.store_settings set vat_rate = 'NaN' where id = 1")).rejects.toThrow(/not_nan/);
    await expect(rows("insert into public.income_history (month, cash_amount) values ('2026-03-01', 'NaN')")).rejects.toThrow(/not_nan/);
    await expect(rows("update public.sales set total = 'NaN' where id = (select id from public.sales limit 1)")).rejects.toThrow(/not_nan/);
    const unguarded = await rows(`
      select c.relname || '.' || a.attname as col
        from pg_attribute a
        join pg_class c on c.oid = a.attrelid
       where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
         and a.atttypid = 'numeric'::regtype
         and not exists (
           select 1 from pg_constraint k
            where k.conrelid = c.oid and k.contype = 'c' and k.convalidated and k.conkey = array[a.attnum]
              and pg_get_constraintdef(k.oid) like '%''NaN''%')
       order by 1`);
    expect(unguarded).toEqual([]);
  });

  it("venta y movimiento bloquean la caja; el cierre la bloquea y solo cierra una abierta", async () => {
    // PGlite es una sola conexión: la carrera no se puede reproducir acá, se fija cómo se toma el bloqueo
    const def = async (fn: string) => (await rows("select pg_get_functiondef($1::regprocedure) as d", [fn]))[0].d as string;
    expect(await def("public.create_sale(uuid, uuid, jsonb, numeric, text, text, boolean)")).toMatch(/status = 'abierta'\s+for share/i);
    expect(await def("public.add_cash_movement(uuid, public.cash_movement_type, numeric, text)")).toMatch(/status = 'abierta'\s+for share/i);
    const close = await def("public.close_cash_session(uuid, numeric, numeric, text)");
    expect(close).toMatch(/status = 'abierta'\s+for update/i);
    expect(close).toMatch(/where id = p_session_id and status = 'abierta';/i);
  });

  it("anon no ejecuta save_promotion ni las funciones nuevas de public", async () => {
    const can = async (role: string, fn: string) =>
      (await rows("select has_function_privilege($1, $2, 'execute') as ok", [role, fn]))[0].ok;
    expect(await can("anon", "public.save_promotion(jsonb)")).toBe(false);
    expect(await can("authenticated", "public.save_promotion(jsonb)")).toBe(true);

    await rows("create function public.qa_nueva() returns integer language sql as 'select 1'");
    expect(await can("anon", "public.qa_nueva()")).toBe(false);
    expect(await can("authenticated", "public.qa_nueva()")).toBe(false);
    await rows("drop function public.qa_nueva()");

    // ninguna función de public queda abierta a PUBLIC (acl null = permisos por defecto = PUBLIC puede ejecutar)
    const open = await rows(`
      select p.oid::regprocedure::text as fn from pg_proc p
       where p.pronamespace = 'public'::regnamespace
         and (p.proacl is null or exists (select 1 from aclexplode(p.proacl) x where x.grantee = 0 and x.privilege_type = 'EXECUTE'))
       order by 1`);
    expect(open).toEqual([]);
    // lo que usa la web pública sigue habilitado
    expect(await can("anon", "public.shop_facets(jsonb)")).toBe(true);
    expect(await can("anon", "public.web_key(text)")).toBe(true);
  });

  it("las promos públicas solo cuentan y listan productos visibles, no archivados y activos", async () => {
    const one = (slug: string, extra: Row = {}) =>
      saveProduct(adminId, { name: `Promo ${slug}`, slug, variants: [{ sku: slug, price: 1000 }], ...extra });
    const visibleId = await one("qa-promo-visible");
    await one("qa-promo-oculto", { is_visible: false });
    await one("qa-promo-archivado");
    await rows("update public.products set archived_at = now() where slug = 'qa-promo-archivado'");
    // visible por otra variante, pero la de la promo está inactiva
    await saveProduct(adminId, {
      name: "Promo inactiva", slug: "qa-promo-inactiva", option_names: ["Color"],
      variants: [
        { sku: "qa-promo-inactiva", attributes: { Color: "A" }, price: 1000, active: false },
        { sku: "qa-promo-inactiva-b", attributes: { Color: "B" }, price: 1000 },
      ],
    });
    const skus = ["QA-PROMO-VISIBLE", "QA-PROMO-OCULTO", "QA-PROMO-ARCHIVADO", "QA-PROMO-INACTIVA"];
    const items = await Promise.all(skus.map(async (sku) => ({ variant_id: (await variantBySku(sku)).id, promo_price: 500 })));
    await as(adminId, () => rows("select public.save_promotion($1::jsonb)", [JSON.stringify({ name: "Promo QA", slug: "promo-qa", items })]));

    const [promo] = await as("anon", () => rows("select * from public.public_promotions where slug = 'promo-qa'"));
    expect(promo.product_count).toBe(1);
    expect(Object.keys(promo)).toEqual([
      "id", "name", "slug", "description", "show_card", "card_title", "card_text", "card_cta", "starts_at", "ends_at",
      "product_count", "card_image",
    ]);
    const listed = await as("anon", () => rows("select * from public.public_promotion_products where promotion_slug = 'promo-qa'"));
    expect(listed).toEqual([{ promotion_slug: "promo-qa", product_id: visibleId }]);
  });

  it("no deja pasar de kg a unidad mientras el stock tiene decimales", async () => {
    const yerba = { name: "Yerba suelta QA", slug: "yerba-suelta-qa", unit: "kg", variants: [{ sku: "QA-SUELTA", price: 9000, initial_stock: 2.5 }] };
    const id = await saveProduct(adminId, yerba);
    const v = await variantBySku("QA-SUELTA");
    const unit = async () => (await rows("select unit from public.products where id = $1", [id]))[0].unit;
    const toUnits = { ...yerba, id, unit: "unidad", variants: [{ id: v.id, sku: "QA-SUELTA", price: 9000 }] };

    await expect(saveProduct(adminId, toUnits)).rejects.toThrow(/No se puede pasar a unidades: el stock tiene decimales/);
    expect(await unit()).toBe("kg");

    // con el stock entero se puede, y lo demás del producto se guarda como siempre
    await as(adminId, () => rows("select public.adjust_stock($1, 0.5, 'Redondeo')", [v.id]));
    await saveProduct(adminId, { ...toUnits, variants: [{ id: v.id, sku: "QA-SUELTA", price: 9500 }] });
    expect(await unit()).toBe("unidad");
    const after = await variantBySku("QA-SUELTA");
    expect(after.stock).toBe(3);
    expect(Number(after.price)).toBe(9500);
  });

  it("una venta y un cierre normales siguen igual; una caja cerrada no recibe nada ni se vuelve a cerrar", async () => {
    const summary = async () =>
      (await as(staffId, () => rows("select expected_cash::float from public.cash_session_summary where session_id = $1", [sessionId])))[0];
    const before = await summary();
    const sale = await sell(staffId, sessionId, "Efectivo", [{ variant_id: grabadoId, quantity: 2 }]);
    expect(Number(sale.total)).toBe(1600); // 2 × 1000 − 20 % en efectivo
    await as(staffId, () => rows("select public.add_cash_movement($1, 'ingreso', 100, 'Cambio')", [sessionId]));
    const expected = before.expected_cash + 1600 + 100;
    expect((await summary()).expected_cash).toBe(expected);

    await as(staffId, () => rows("select public.close_cash_session($1, $2, 0, 'Cierre QA')", [sessionId, expected]));
    const closed = async () =>
      (await rows("select status, expected_cash::float, counted_cash::float, difference::float, notes from public.cash_sessions where id = $1", [sessionId]))[0];
    const first = await closed();
    expect(first).toEqual({ status: "cerrada", expected_cash: expected, counted_cash: expected, difference: 0, notes: "Cierre QA" });

    await expect(sell(staffId, sessionId, "Efectivo", [{ variant_id: grabadoId, quantity: 1 }])).rejects.toThrow(/no está abierta/);
    await expect(as(staffId, () => rows("select public.add_cash_movement($1, 'egreso', 1, 'x')", [sessionId]))).rejects.toThrow(/no está abierta/);
    await expect(as(adminId, () => rows("select public.close_cash_session($1, 1, 0, 'Otra vez')", [sessionId]))).rejects.toThrow(/no está abierta/);
    expect(await closed()).toEqual(first);
  });
});

describe("migraciones-completas.sql", () => {
  it("tiene todas las migraciones de supabase/migrations, en orden y al día", () => {
    const lf = (s: string) => s.replace(/\r\n/g, "\n");
    const all = lf(readFileSync(path.join(root, "supabase/migraciones-completas.sql"), "utf8"));
    const files = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
    const marks = [...all.matchAll(/^-- ===== supabase\/migrations\/(.+) =====$/gm)];
    expect(marks.map((m) => m[1])).toEqual(files);
    marks.forEach((m, i) => {
      const end = i + 1 < marks.length ? marks[i + 1].index : all.length;
      const segment = all.slice(m.index + m[0].length, end).trim();
      expect(segment, m[1]).toBe(lf(readFileSync(path.join(migrationsDir, m[1]), "utf8")).trim());
    });
  });
});
