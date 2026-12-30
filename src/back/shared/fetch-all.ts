/** PostgREST devuelve hasta 1000 filas por pedido, aunque se pidan más. */
const CHUNK = 1000;

type Page<T> = PromiseLike<{ data: T[] | null; error: unknown }>;

/**
 * Todas las filas de una consulta, pidiéndolas de a tandas. `page` tiene que ordenar por algo único
 * (ej. el id al final): si no, una fila puede repetirse o faltar entre una tanda y otra.
 * Si una tanda falla, falla todo: con filas de menos, un total sería un número equivocado.
 */
export async function fetchAll<T>(page: (from: number, to: number) => Page<T>, limit = Infinity): Promise<T[]> {
  const rows: T[] = [];
  while (rows.length < limit) {
    const size = Math.min(CHUNK, limit - rows.length);
    const { data, error } = await page(rows.length, rows.length + size - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < size) break;
  }
  return rows;
}
