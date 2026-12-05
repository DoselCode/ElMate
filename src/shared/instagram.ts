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

// ---- API oficial (Instagram API con inicio de sesión de Instagram) -------------------------

export const INSTAGRAM_GRAPH = "https://graph.instagram.com";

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

/** El token se renueva cuando pasó una semana desde la última vez (dura 60 días; Instagram pide al menos 24 h). */
export const INSTAGRAM_REFRESH_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

export function shouldRefreshInstagramToken(refreshedAt: string | Date, now: Date = new Date()): boolean {
  const t = new Date(refreshedAt).getTime();
  return !Number.isFinite(t) || now.getTime() - t >= INSTAGRAM_REFRESH_AFTER_MS;
}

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
