import "server-only";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";

/**
 * Cliente con la clave de servicio: se saltea RLS. Solo para datos que nadie de afuera debe leer y que
 * la web necesita del lado del servidor (hoy, el token de Instagram). Nunca se usa con datos del usuario
 * sin chequear antes el permiso, y la clave nunca llega al navegador (no lleva NEXT_PUBLIC_).
 * Devuelve null si la clave no está configurada: quien lo usa sigue sin esa función.
 */
export function createServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createSupabaseClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
