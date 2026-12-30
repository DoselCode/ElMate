import "server-only";
import { requireAdmin, requireStaff } from "@/back/admin/auth/session";
import { dataOrThrow } from "@/back/shared/db-errors";
import { createClient } from "@/back/shared/supabase/server";
import { createServiceClient } from "@/back/shared/supabase/service";
import { fetchInstagramAccount } from "@/back/shared/instagram-api";
import type { StoreSettingsInput } from "@/shared/schemas/settings";
import type { PaymentMethod } from "@/shared/types";

const toMethod = (m: PaymentMethod): PaymentMethod => ({ ...m, adjustment_pct: Number(m.adjustment_pct) });

/** Formas de pago en el orden del local. `includeInactive` es para la pantalla de configuración. */
export async function getPaymentMethods(includeInactive = false): Promise<PaymentMethod[]> {
  const supabase = await createClient();
  let query = supabase.from("payment_methods").select("id, name, adjustment_pct, is_cash, sort_order, active");
  if (!includeInactive) query = query.eq("active", true);
  const [, res] = await Promise.all([requireStaff(), query.order("sort_order").order("name")]);
  return ((dataOrThrow(res, "las formas de pago") ?? []) as PaymentMethod[]).map(toMethod);
}

/** Ajuste del efectivo (ej: −20): la ganancia de la lista se calcula sobre ese precio. */
export async function getCashAdjustmentPct(): Promise<number> {
  const methods = await getPaymentMethods();
  return methods.find((m) => m.is_cash)?.adjustment_pct ?? 0;
}

/** Datos del local para el formulario de "Datos del local". Solo admin. */
export async function getStoreSettings(): Promise<StoreSettingsInput> {
  const supabase = await createClient();
  // La lectura va en paralelo con el chequeo de admin (RLS igual protege la tabla): un viaje menos
  const [, res] = await Promise.all([
    requireAdmin(),
    supabase.from("store_settings").select("*").eq("id", 1).maybeSingle(),
  ]);
  // Con un error, el formulario saldría vacío y al guardarlo borraría los datos del local
  const s = dataOrThrow(res, "los datos del local") ?? {};
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  return {
    name: text(s.name) || "El Mate",
    tagline: text(s.tagline),
    whatsappNumber: text(s.whatsapp_number),
    phone: text(s.phone),
    address: text(s.address),
    instagramUrl: text(s.instagram_url),
    instagramPosts: Array.isArray(s.instagram_posts) ? s.instagram_posts.join("\n") : "",
    hoursWeekdays: text(s.hours_weekdays),
    hoursSaturday: text(s.hours_saturday),
    hoursSunday: text(s.hours_sunday),
    logo: text(s.logo),
    heroVideo: text(s.hero_video),
    homeTexts:
      s.home_texts && typeof s.home_texts === "object" && !Array.isArray(s.home_texts)
        ? Object.fromEntries(Object.entries(s.home_texts as Record<string, unknown>).map(([k, v]) => [k, text(v)]))
        : {},
  };
}

/** Estado de "Instagram conectado" para "Datos del local". Solo admin. */
export type InstagramStatus =
  /** Falta SUPABASE_SERVICE_ROLE_KEY en el servidor: no se puede conectar. */
  | { state: "unavailable" }
  | { state: "disconnected" }
  /** `working`: si el token anda ahora (se prueba al abrir la pantalla); si no, `error` dice por qué. */
  | { state: "connected"; username: string | null; expiresAt: string | null; working: boolean; error: string | null };

export async function getInstagramStatus(): Promise<InstagramStatus> {
  await requireAdmin();
  const supabase = createServiceClient();
  if (!supabase) return { state: "unavailable" };
  const { data, error } = await supabase
    .from("instagram_connection")
    .select("access_token, user_id, username, expires_at")
    .eq("id", 1)
    .maybeSingle();
  // Sin la tabla (migración sin aplicar) se comporta como si no se pudiera conectar
  if (error) return { state: "unavailable" };
  if (!data) return { state: "disconnected" };
  // Sin cuenta guardada (conexión hecha con el login viejo) la home no puede pedir publicaciones
  if (!data.user_id) {
    return { state: "connected", username: data.username as string | null, expiresAt: data.expires_at as string | null, working: false, error: "Falta la cuenta: volvé a conectar con un token nuevo." };
  }
  const check = await fetchInstagramAccount(data.access_token as string, { userId: data.user_id as string });
  return {
    state: "connected",
    username: (check.ok ? check.account.username : null) ?? (data.username as string | null),
    expiresAt: data.expires_at as string | null,
    working: check.ok,
    error: check.ok ? null : check.error,
  };
}
