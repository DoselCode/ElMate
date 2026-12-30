/** Intento de cobro: `id` identifica la venta ante la base; `content`, lo que se quiso cobrar. */
export type SaleAttempt = { id: string; content: string };

/**
 * Si se corta internet al cobrar, no se sabe si la venta llegó a registrarse. Al reintentar la misma venta se
 * manda el mismo id y la base no la registra dos veces; si algo cambió, es otra venta y lleva otro id.
 */
export function saleAttempt(previous: SaleAttempt | null, sale: unknown, newId: () => string): SaleAttempt {
  const content = JSON.stringify(sale);
  return previous?.content === content ? previous : { id: newId(), content };
}
