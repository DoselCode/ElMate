-- Limpieza de los movimientos de stock de prueba (los anteriores al 02/12/2026).
-- Correr en Supabase → SQL Editor. Es la base real: no hay otra de pruebas.
--
-- Qué borra: el historial de movimientos anterior a la fecha de corte. El stock actual de cada producto
-- NO cambia (vive en product_variants.stock).
-- Qué NO borra:
--   · Los movimientos desde la fecha de corte: son del uso real del local.
--   · Los de ventas que siguen vigentes, de cualquier fecha: al anular una venta, el stock se devuelve leyendo
--     esos movimientos. Si una venta era de prueba, primero anularla en el panel y después correr esto.
--
-- No se puede deshacer. Antes: descargar el Excel de Movimientos y hacer una copia (docs/BACKUPS.md).
-- Si cambia la fecha de corte, cambiarla en los pasos 1 y 2.

-- PASO 1: mirar qué se borraría (correr solo esto primero)
select m.type, m.reason, count(*) as cantidad, min(m.created_at) as primero, max(m.created_at) as ultimo
from public.stock_movements m
left join public.sales s on s.id = m.sale_id
where m.created_at < timestamptz '2026-12-02 00:00-03'
  and (m.sale_id is null or s.status = 'anulada')
group by m.type, m.reason
order by m.type, m.reason;

-- PASO 2: borrar. Correr este bloque entero junto.
-- El historial está protegido contra borrados: se apaga la protección solo durante esta transacción
begin;
alter table public.stock_movements disable trigger stock_movements_no_change;
delete from public.stock_movements m
where m.created_at < timestamptz '2026-12-02 00:00-03'
  and (m.sale_id is null or exists (select 1 from public.sales s where s.id = m.sale_id and s.status = 'anulada'));
alter table public.stock_movements enable trigger stock_movements_no_change;
commit;

-- PASO 3: comprobar. Repetir el paso 1: no tiene que devolver ninguna fila.
