import "server-only";
import { INSTAGRAM_GRAPH, parseInstagramAccounts, pickInstagramAccount, type InstagramAccount } from "@/shared/instagram";

export type InstagramAccountCheck = { ok: true; account: InstagramAccount } | { ok: false; error: string };

/**
 * Cuenta de Instagram a la que da acceso el token (inicio de sesión unificado de Meta).
 * - Con `userId` (ya conectada): se pide esa cuenta, para comprobar que el token sigue andando.
 * - Sin `userId` (al conectar): se listan las cuentas asignadas al token y se elige con `preferredUsername`.
 * Si Instagram rechaza el token, el error lleva su mensaje (token mal copiado, sin permiso, revocado...).
 */
export async function fetchInstagramAccount(
  token: string,
  { userId, preferredUsername }: { userId?: string | null; preferredUsername?: string | null } = {},
): Promise<InstagramAccountCheck> {
  try {
    const path = userId ? `/${encodeURIComponent(userId)}` : "/me/assigned_instagram_accounts";
    const res = await fetch(`${INSTAGRAM_GRAPH}${path}?${new URLSearchParams({ fields: "id,username", access_token: token })}`, { cache: "no-store" });
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, error: `Instagram rechazó el token: ${graphErrorMessage(body) || `error ${res.status}`}.` };
    if (userId) {
      const [account] = parseInstagramAccounts({ data: [body] });
      return account ? { ok: true, account } : { ok: false, error: "Instagram no devolvió la cuenta conectada." };
    }
    return pickInstagramAccount(parseInstagramAccounts(body), preferredUsername ?? null);
  } catch {
    return { ok: false, error: "No se pudo hablar con Instagram. Probá de nuevo en un rato." };
  }
}

/** Mensaje de error de la API de Meta ({ error: { message } }), recortado. */
export function graphErrorMessage(body: unknown): string {
  const message = (body as { error?: { message?: unknown } } | null)?.error?.message;
  return typeof message === "string" ? message.slice(0, 300) : "";
}
