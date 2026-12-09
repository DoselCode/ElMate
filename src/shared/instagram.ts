/**
 * Links de publicaciones de Instagram: se pegan en "Datos del local" y la home las muestra incrustadas
 * (https://www.instagram.com/p/CODIGO/embed). Funciones puras: las usan el formulario, el servidor y la web.
 */

export const MAX_INSTAGRAM_POSTS = 6;

const POST_RE = /^https?:\/\/(?:www\.|m\.)?instagram\.com\/(?:[A-Za-z0-9_.]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]{5,})/i;

/** Link canónico de la publicación (sin parámetros ni perfil), o null si no es de una publicación/reel. */
export function normalizeInstagramPost(raw: string): string | null {
  const m = POST_RE.exec(raw.trim());
  if (!m) return null;
  const kind = m[1].toLowerCase() === "p" ? "p" : m[1].toLowerCase() === "tv" ? "tv" : "reel";
  return `https://www.instagram.com/${kind}/${m[2]}/`;
}

/** Link de Instagram válido (https y dominio instagram.com): evita javascript: y sitios ajenos en los enlaces de la web. */
export function isInstagramUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" && (u.hostname === "instagram.com" || u.hostname === "www.instagram.com");
  } catch {
    return false;
  }
}

/**
 * Dirección del iframe de una publicación ya normalizada. Los reels se incrustan por /p/: con /reel/ el embed
 * manda a la cuenta en vez de reproducirse en la web.
 */
export const instagramEmbedUrl = (post: string): string => `${post.replace("/reel/", "/p/")}embed`;

export const INSTAGRAM_ORIGIN = "https://www.instagram.com";

/**
 * Dirección del iframe con los mismos parámetros que arma el embed.js oficial de Instagram
 * (`cr=1` y compañía): así el iframe se comporta como un embed oficial y avisa a la página cuando carga.
 */
export function instagramEmbedSrc(post: string, page: { width: number; origin: string; path: string }): string {
  const params = new URLSearchParams({ cr: "1", v: "14", wp: String(Math.round(page.width)), rd: page.origin, rp: page.path.slice(0, 200) });
  return `${instagramEmbedUrl(post)}/?${params}`;
}

/** Tipos de aviso que el iframe de Instagram le manda a la página cuando la publicación carga. */
const EMBED_MESSAGE_TYPES = new Set(["LOADING", "MEASURE", "MOUNTED"]);

/**
 * ¿Es un aviso del embed de Instagram? Llegan como JSON desde www.instagram.com. Si Instagram bloquea
 * el embed (redirige al login, que no se deja incrustar) no llega ninguno.
 */
export function isInstagramEmbedMessage(origin: string, data: unknown): boolean {
  if (origin !== INSTAGRAM_ORIGIN || typeof data !== "string") return false;
  try {
    const msg: unknown = JSON.parse(data);
    return typeof msg === "object" && msg !== null && EMBED_MESSAGE_TYPES.has(String((msg as { type?: unknown }).type));
  } catch {
    return false;
  }
}

/**
 * Interpreta el texto del formulario (un link por línea o separados por espacios/comas).
 * `invalid`: lo que no es un link de publicación; `urls`: los válidos, sin repetir y en el orden en que se pegaron.
 */
export function parseInstagramPosts(text: string): { urls: string[]; invalid: string[] } {
  const urls: string[] = [];
  const invalid: string[] = [];
  for (const token of text.split(/[\s,;]+/).filter(Boolean)) {
    const url = normalizeInstagramPost(token);
    if (!url) invalid.push(token);
    else if (!urls.includes(url)) urls.push(url);
  }
  return { urls, invalid };
}

// ---- API oficial (Instagram API con inicio de sesión unificado) ------------------------------
// Las apps nuevas de Meta solo ofrecen el inicio de sesión unificado: el token es de un "usuario del sistema"
// del portafolio, se usa contra graph.facebook.com y su vencimiento se elige al crear la configuración
// (se recomienda "Nunca"). Con ese token /me es el usuario del sistema, no la cuenta de Instagram.

export const INSTAGRAM_GRAPH = "https://graph.facebook.com/v27.0";

/** Cuenta de Instagram a la que da acceso el token. */
export type InstagramAccount = { id: string; username: string | null };

/** Respuesta de GET /me/assigned_instagram_accounts → cuentas con id. */
export function parseInstagramAccounts(json: unknown): InstagramAccount[] {
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  const out: InstagramAccount[] = [];
  for (const raw of data) {
    if (typeof raw !== "object" || raw === null) continue;
    const a = raw as Record<string, unknown>;
    if (typeof a.id !== "string" && typeof a.id !== "number") continue;
    out.push({ id: String(a.id), username: typeof a.username === "string" ? a.username : null });
  }
  return out;
}

/** Usuario del link de un perfil (https://www.instagram.com/elmate.cordoba/ → "elmate.cordoba"), o null. */
export function instagramProfileUsername(raw: string): string | null {
  if (!isInstagramUrl(raw)) return null;
  const [first, ...rest] = new URL(raw.trim()).pathname.split("/").filter(Boolean);
  if (!first || rest.length > 0 || !/^[A-Za-z0-9_.]+$/.test(first)) return null;
  return first.toLowerCase();
}

/**
 * Cuenta a mostrar. Si el token da acceso a varias (por ejemplo la del local y la de quien hizo la app),
 * se usa la del link de Instagram de "Datos del local"; si ninguna coincide, no se adivina.
 */
export function pickInstagramAccount(
  accounts: InstagramAccount[],
  preferredUsername: string | null,
): { ok: true; account: InstagramAccount } | { ok: false; error: string } {
  if (accounts.length === 0) {
    return { ok: false, error: "El token no tiene ninguna cuenta de Instagram asignada. En Meta, generalo desde la fila de la cuenta del local." };
  }
  if (accounts.length === 1) return { ok: true, account: accounts[0] };
  const wanted = preferredUsername?.toLowerCase();
  const match = wanted ? accounts.find((a) => a.username?.toLowerCase() === wanted) : undefined;
  if (match) return { ok: true, account: match };
  const names = accounts.map((a) => (a.username ? `@${a.username}` : a.id)).join(", ");
  return {
    ok: false,
    error: `El token da acceso a varias cuentas (${names}) y ninguna coincide con el link de Instagram de "Datos del local". Guardá el link del perfil del local y probá de nuevo.`,
  };
}

/** Publicación leída de la API, lista para mostrar en la home. */
export type InstagramMedia = {
  id: string;
  permalink: string;
  /** Foto (o portada del video). Es una URL firmada del CDN de Instagram que vence: se vuelve a pedir seguido. */
  image: string;
  caption: string;
  kind: "image" | "video" | "carousel";
  timestamp: string | null;
};

const isHttps = (v: unknown, host?: RegExp): v is string => {
  if (typeof v !== "string") return false;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && (!host || host.test(u.hostname));
  } catch {
    return false;
  }
};

/**
 * Respuesta de GET /me/media → publicaciones para la home. Descarta lo que no se puede mostrar (sin foto,
 * links raros) y devuelve hasta `limit`, en el orden de Instagram (la más nueva primero).
 */
export function parseInstagramMedia(json: unknown, limit = MAX_INSTAGRAM_POSTS): InstagramMedia[] {
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  const out: InstagramMedia[] = [];
  for (const raw of data) {
    if (out.length >= limit) break;
    if (typeof raw !== "object" || raw === null) continue;
    const m = raw as Record<string, unknown>;
    const type = String(m.media_type ?? "");
    const kind = type === "VIDEO" ? "video" : type === "CAROUSEL_ALBUM" ? "carousel" : "image";
    // Los videos traen la portada aparte (media_url es el video)
    const image = kind === "video" ? m.thumbnail_url : m.media_url ?? m.thumbnail_url;
    if (typeof m.id !== "string" || !isHttps(image) || !isHttps(m.permalink, /(^|\.)instagram\.com$/)) continue;
    out.push({
      id: m.id,
      permalink: m.permalink,
      image,
      caption: typeof m.caption === "string" ? m.caption.trim() : "",
      kind,
      timestamp: typeof m.timestamp === "string" ? m.timestamp : null,
    });
  }
  return out;
}
