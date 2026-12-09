"use server";

import { revalidatePath } from "next/cache";
import { getAdminOrNull } from "@/back/admin/auth/session";
import { friendlyDbError } from "@/back/shared/db-errors";
import { createClient } from "@/back/shared/supabase/server";
import { createServiceClient } from "@/back/shared/supabase/service";
import { fetchInstagramAccount } from "@/back/shared/instagram-api";
import { fieldErrors } from "@/shared/schemas/product";
import { paymentMethodsSchema } from "@/shared/schemas/payment-methods";
import { instagramProfileUsername, parseInstagramPosts } from "@/shared/instagram";
import { storeSettingsSchema } from "@/shared/schemas/settings";
import type { ActionResult } from "@/shared/types";

/** Guarda "Datos del local" y refresca la web pública (footer, WhatsApp del carrito). */
export async function saveStoreSettingsAction(input: unknown): Promise<ActionResult> {
  if (!(await getAdminOrNull())) return { ok: false, error: "Solo un administrador puede hacer esto." };

  const parsed = storeSettingsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Revisá los datos ingresados.", fieldErrors: fieldErrors(parsed.error) };
  const s = parsed.data;
  const orNull = (v: string) => v || null;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("store_settings")
    .update({
      name: s.name,
      tagline: orNull(s.tagline),
      whatsapp_number: orNull(s.whatsappNumber),
      phone: orNull(s.phone),
      address: orNull(s.address),
      instagram_url: orNull(s.instagramUrl),
      instagram_posts: parseInstagramPosts(s.instagramPosts).urls,
      hours_weekdays: orNull(s.hoursWeekdays),
      hours_saturday: orNull(s.hoursSaturday),
      hours_sunday: orNull(s.hoursSunday),
      logo: orNull(s.logo),
      hero_video: orNull(s.heroVideo),
      // Solo los textos cambiados: los vacíos vuelven al texto por defecto de la web
      home_texts: Object.fromEntries(Object.entries(s.homeTexts).filter(([, v]) => v !== "")),
    })
    .eq("id", 1)
    .select("id");
  if (error) return { ok: false, error: friendlyDbError(error) };
  if (!data?.length) return { ok: false, error: "No se pudo guardar: falta la fila de configuración en la base." };

  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Conecta la cuenta de Instagram con el token generado en Meta for Developers (inicio de sesión unificado).
 * Antes de guardarlo se prueba contra Instagram: si lo rechaza, no se guarda nada.
 */
export async function connectInstagramAction(input: unknown): Promise<ActionResult<{ username: string | null }>> {
  if (!(await getAdminOrNull())) return { ok: false, error: "Solo un administrador puede hacer esto." };
  const supabase = createServiceClient();
  if (!supabase) return { ok: false, error: "Falta configurar SUPABASE_SERVICE_ROLE_KEY en el servidor." };

  // Se aceptan espacios o saltos de línea sobrantes al pegar
  const token = typeof input === "string" ? input.replace(/\s+/g, "") : "";
  if (token.length < 20 || token.length > 1000 || !/^[\w.|-]+$/.test(token)) {
    return { ok: false, error: "Eso no parece un token de Instagram. Copialo completo desde Meta for Developers." };
  }
  // Si el token da acceso a varias cuentas, se usa la del link de Instagram guardado en "Datos del local"
  const db = await createClient();
  const { data: settings } = await db.from("store_settings").select("instagram_url").eq("id", 1).maybeSingle();
  const profileUrl = typeof settings?.instagram_url === "string" ? settings.instagram_url : "";
  const check = await fetchInstagramAccount(token, { preferredUsername: instagramProfileUsername(profileUrl) });
  if (!check.ok) return { ok: false, error: check.error };

  const now = new Date();
  const { error } = await supabase.from("instagram_connection").upsert({
    id: 1,
    access_token: token,
    user_id: check.account.id,
    username: check.account.username,
    // El vencimiento lo elige quien crea la configuración en Meta (se recomienda "Nunca"): no se conoce acá
    expires_at: null,
    refreshed_at: now.toISOString(),
    connected_at: now.toISOString(),
  });
  if (error) return { ok: false, error: "No se pudo guardar la conexión. ¿Está aplicada la migración de Instagram en la base?" };

  revalidatePath("/", "layout");
  return { ok: true, username: check.account.username };
}

/** Desconecta Instagram: la home vuelve a usar los links pegados a mano. */
export async function disconnectInstagramAction(): Promise<ActionResult> {
  if (!(await getAdminOrNull())) return { ok: false, error: "Solo un administrador puede hacer esto." };
  const supabase = createServiceClient();
  if (!supabase) return { ok: false, error: "Falta configurar SUPABASE_SERVICE_ROLE_KEY en el servidor." };
  const { error } = await supabase.from("instagram_connection").delete().eq("id", 1);
  if (error) return { ok: false, error: "No se pudo desconectar. Probá de nuevo." };
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Guarda la lista completa de formas de pago (orden incluido). No se borran: las que ya se usaron
 * en ventas quedan en el historial; para dejar de usarlas se desactivan.
 */
export async function savePaymentMethodsAction(input: unknown): Promise<ActionResult> {
  if (!(await getAdminOrNull())) return { ok: false, error: "Solo un administrador puede hacer esto." };

  const parsed = paymentMethodsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Revisá las formas de pago.", fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  for (const [i, m] of parsed.data.entries()) {
    const row = { name: m.name, adjustment_pct: m.adjustmentPct, is_cash: m.isCash, active: m.active, sort_order: i + 1 };
    const { error } = m.id
      ? await supabase.from("payment_methods").update(row).eq("id", m.id)
      : await supabase.from("payment_methods").insert(row);
    if (error) return { ok: false, error: friendlyDbError(error) };
  }

  revalidatePath("/admin", "layout");
  revalidatePath("/", "layout");
  return { ok: true };
}
