import "server-only";
import { graphErrorMessage } from "@/back/shared/instagram-api";
import { createServiceClient } from "@/back/shared/supabase/service";
import { INSTAGRAM_GRAPH, parseInstagramMedia, type InstagramMedia } from "@/shared/instagram";

/**
 * Últimas publicaciones de Instagram por la API oficial (inicio de sesión unificado de Meta), para la home.
 *
 * El token y la cuenta viven en public.instagram_connection (solo los lee el servidor, con la clave de
 * servicio). El token no se renueva acá: su vencimiento se elige al crear la configuración en Meta
 * (se recomienda "Nunca"); si deja de andar, el panel lo avisa y se pega uno nuevo.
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
      .select("access_token, user_id")
      .eq("id", 1)
      .maybeSingle();
    if (error) throw error;
    // Sin cuenta guardada no se sabe de quién pedir las publicaciones: se vuelve a conectar desde el panel
    if (!conn?.user_id) return null;

    const params = new URLSearchParams({ fields: FIELDS, limit: "12", access_token: conn.access_token as string });
    const url = `${INSTAGRAM_GRAPH}/${encodeURIComponent(conn.user_id as string)}/media?${params}`;
    const res = await fetch(url, { next: { revalidate: FEED_REVALIDATE_SECONDS, tags: ["instagram-feed"] } });
    if (!res.ok) {
      console.error("Instagram: no se pudieron leer las publicaciones", res.status, graphErrorMessage(await res.json().catch(() => null)));
      return null;
    }
    const posts = parseInstagramMedia(await res.json());
    return posts.length ? posts : null;
  } catch (error) {
    console.error("Instagram: error al armar las publicaciones", error);
    return null;
  }
}
