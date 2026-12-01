/** Helpers de parámetros de URL (?q=...&page=2), usados por las consultas y por la paginación. */

export type SearchParams = Record<string, string | string[] | undefined>;

export const PAGE_SIZE = 25;
/** Años que se pueden pedir en Ingresos (?year=). */
export const INCOME_MIN_YEAR = 2000;
export const INCOME_MAX_YEAR = 2100;
/** El historial de ventas se pagina de a 10 para que se vea siempre el paginador. */
export const SALES_PAGE_SIZE = 10;

/** Valor de un searchParam como string (si viene repetido, el primero). */
export function param(sp: SearchParams, key: string): string {
  const v = sp[key];
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? "";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Un uuid válido, o "" (un valor armado a mano en la URL no llega a la base). */
export function uuidParam(sp: SearchParams, key: string): string {
  const v = param(sp, key);
  return UUID.test(v) ? v : "";
}

export function pageParam(sp: SearchParams): number {
  const n = Number.parseInt(param(sp, "page"), 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 10_000) : 1;
}

/**
 * Texto de búsqueda seguro para armar un filtro .or() de PostgREST: se quitan los caracteres que
 * rompen la sintaxis (, ( ) " \ *) y los comodines de LIKE que ingrese el usuario.
 */
export function safeSearch(text: string): string {
  return text.replace(/[,()"\\*%_]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}

/** Arma "?a=1&b=2" omitiendo vacíos, para los links de paginación. */
export function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && String(v) !== "") usp.set(k, String(v));
  }
  const s = usp.toString();
  return s ? `?${s}` : "";
}
