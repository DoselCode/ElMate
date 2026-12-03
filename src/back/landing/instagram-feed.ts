import "server-only";
import { createServiceClient } from "@/back/shared/supabase/service";
import { INSTAGRAM_GRAPH, parseInstagramMedia, shouldRefreshInstagramToken, type InstagramMedia } from "@/shared/instagram";

/**
 * Últimas publicaciones de Instagram por la API oficial, para la home.
 *
 * El token vive en public.instagram_connection (solo lo lee el servidor, con la clave de servicio). Dura 60
 * días: cuando pasa una semana desde la última renovación, se renueva acá mismo y se guarda el nuevo.
 * Las publicaciones se piden a Instagram como mucho cada 30 minutos (caché de fetch de Next): así las fotos,
 * que son URLs firmadas que vencen, siempre están frescas.
 *
 * Devuelve null si no hay conexión o algo falla: la home usa entonces los links pegados a mano.
 */

const FEED_REVALIDATE_SECONDS = 30 * 60;
const FIELDS = "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp";

export async function getInstagramFeed(): Promise<InstagramMedia[] | null> {
  if (process.env.ELMATE_DEMO === "1") return null;
  const supabase = createServiceClient();
  if (!supabase) return null;

  try {
    const { data: conn, error } = await supabase
      .from("instagram_connection")
      .select("access_token, refreshed_at")
      .eq("id", 1)
      .maybeSingle();
    if (error) throw error;
    if (!conn) return null;

    let token = conn.access_token as string;
    if (shouldRefreshInstagramToken(conn.refreshed_at)) token = (await refreshToken(supabase, token)) ?? token;

    const url = `${INSTAGRAM_GRAPH}/me/media?${new URLSearchParams({ fields: FIELDS, limit: "12", access_token: token })}`;
    const res = await fetch(url, { next: { revalidate: FEED_REVALIDATE_SECONDS, tags: ["instagram-feed"] } });
    if (!res.ok) {
      console.error("Instagram: no se pudieron leer las publicaciones", res.status, await errorMessage(res));
      return null;
    }
    const posts = parseInstagramMedia(await res.json());
    return posts.length ? posts : null;
  } catch (error) {
    console.error("Instagram: error al armar las publicaciones", error);
    return null;
  }
}

type Service = NonNullable<ReturnType<typeof createServiceClient>>;

/**
 * Pide a Instagram un token nuevo (otros 60 días) y lo guarda. Solo pisa el guardado si sigue siendo el
 * mismo que se renovó: si dos visitas renuevan a la vez, queda el primero y no se mezclan.
 */
async function refreshToken(supabase: Service, token: string): Promise<string | null> {
  try {
    const url = `${INSTAGRAM_GRAPH}/refresh_access_token?${new URLSearchParams({ grant_type: "ig_refresh_token", access_token: token })}`;
    const res = await fetch(url, { cache: "no-store" });
    const body = (await res.json().catch(() => null)) as { access_token?: unknown; expires_in?: unknown } | null;
    if (!res.ok || typeof body?.access_token !== "string") {
      console.error("Instagram: no se pudo renovar el token", res.status, JSON.stringify(body)?.slice(0, 300));
      return null;
    }
    const expiresIn = typeof body.expires_in === "number" ? body.expires_in : 60 * 24 * 60 * 60;
    const now = new Date();
    const { error } = await supabase
      .from("instagram_connection")
      .update({
        access_token: body.access_token,
        refreshed_at: now.toISOString(),
        expires_at: new Date(now.getTime() + expiresIn * 1000).toISOString(),
      })
      .eq("id", 1)
      .eq("access_token", token);
    if (error) console.error("Instagram: no se pudo guardar el token renovado", error);
    return body.access_token;
  } catch (error) {
    console.error("Instagram: error al renovar el token", error);
    return null;
  }
}

async function errorMessage(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: { message?: unknown } } | null;
  return typeof body?.error?.message === "string" ? body.error.message.slice(0, 300) : "";
}
