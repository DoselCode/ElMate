import "server-only";
import { INSTAGRAM_GRAPH } from "@/shared/instagram";

/** Cuenta dueña del token, o null si Instagram lo rechaza (vencido, revocado o mal copiado). */
export async function fetchInstagramMe(token: string): Promise<{ userId: string | null; username: string | null } | null> {
  try {
    const url = `${INSTAGRAM_GRAPH}/me?${new URLSearchParams({ fields: "user_id,username", access_token: token })}`;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return null;
    const body = (await res.json()) as { user_id?: unknown; id?: unknown; username?: unknown };
    const userId = body.user_id ?? body.id;
    return {
      userId: typeof userId === "string" || typeof userId === "number" ? String(userId) : null,
      username: typeof body.username === "string" ? body.username : null,
    };
  } catch {
    return null;
  }
}
