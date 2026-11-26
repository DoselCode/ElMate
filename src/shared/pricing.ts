/**
 * Precios como la lista del local (Excel "LISTA PRODUCTOS SOFTWARE"):
 *
 *   precio en efectivo = costo ÷ (1 − ganancia), redondeado a $10
 *   precio de lista    = precio en efectivo ÷ (1 + ajuste del efectivo)   (efectivo −20 % → ÷ 0,8)
 *
 * El precio de lista es el que se guarda en la variante; cada forma de pago aplica su ajuste
 * sobre la lista al vender (efectivo −20 %, débito/transferencia −15 %, 3 cuotas −10 %…).
 */

/** Redondeo del precio en efectivo, como la lista del local. */
export const CASH_ROUNDING = 10;

/**
 * Redondeo a centavos igual que round(x, 2) de Postgres: la mitad se aleja del cero (−688,125 → −688,13) y sin el
 * ruido de los binarios (1,005 → 1,01). Math.round lleva la mitad hacia arriba (−688,125 → −688,12), así que el POS
 * y la web mostraban un centavo distinto del que guardaba la venta.
 */
export function roundCents(n: number): number {
  if (!Number.isFinite(n)) return n;
  const micro = Math.round(Math.abs(n) * 1e6); // a millonésimas: borra el ruido binario antes de redondear
  const c = Math.floor((micro + 5000) / 10000);
  return (Math.sign(n) * c) / 100 || 0; // || 0: nunca −0
}

/** Ajuste de una forma de pago sobre un importe y el total resultante, igual que create_sale. */
export function adjustedTotal(base: number, adjustmentPct: number): { adjustment: number; total: number } {
  const adjustment = roundCents((base * adjustmentPct) / 100);
  return { adjustment, total: roundCents(base + adjustment) };
}

/** Precio de lista con un ajuste aplicado (−20 → 20 % menos). */
export function applyAdjustment(listPrice: number, adjustmentPct: number): number {
  return adjustedTotal(listPrice, adjustmentPct).total;
}

/**
 * Precio en efectivo y de lista a partir de costo y % de ganancia.
 * `cashAdjustmentPct` es el ajuste de la forma de pago en efectivo (normalmente −20).
 * Devuelve null si los datos no alcanzan para calcular (sin costo o ganancia fuera de rango).
 */
export function priceFromCost(
  cost: number,
  marginPct: number,
  cashAdjustmentPct: number,
): { cashPrice: number; listPrice: number } | null {
  if (!(cost > 0) || !(marginPct >= 0 && marginPct < 100) || !(cashAdjustmentPct > -100)) return null;
  const cashPrice = Math.round(cost / (1 - marginPct / 100) / CASH_ROUNDING) * CASH_ROUNDING;
  const listPrice = roundCents(cashPrice / (1 + cashAdjustmentPct / 100));
  return { cashPrice, listPrice };
}

/** % de ganancia real de un precio de lista dado (para mostrar cuando el precio se pisa a mano). */
export function marginOf(listPrice: number, cost: number, cashAdjustmentPct: number): number | null {
  const cash = applyAdjustment(listPrice, cashAdjustmentPct);
  if (!(cash > 0) || !(cost >= 0)) return null;
  return Math.round((1 - cost / cash) * 1000) / 10;
}

/** Highest discount shown on the web: a 99.5 % cut must not read as "-100%" (the item is not free). */
const MAX_SHOWN_DISCOUNT = 99;

/** Discount badge value from an already rounded percentage (e.g. `discount_pct` from the public views). */
export function badgePct(pct: number | null): number | null {
  if (!pct || pct <= 0) return null;
  return Math.min(pct, MAX_SHOWN_DISCOUNT);
}

/** Rounded discount percentage of a sale price against its previous price, capped for display. */
export function discountPct(price: number, compareAt: number | null): number | null {
  if (!compareAt || compareAt <= price) return null;
  return badgePct(Math.round(100 * (1 - price / compareAt)));
}
