import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { dataOrThrow } from "@/back/shared/db-errors";
import { createClient } from "@/back/shared/supabase/server";
import { homeFor } from "@/shared/roles";
import type { Role } from "@/shared/types";

/**
 * Sesión y permisos del panel. Es la única puerta para saber quién está logueado y qué puede hacer:
 * páginas, consultas y acciones del admin pasan por acá.
 */

export type CurrentUser = {
  id: string;
  email: string | null;
  fullName: string;
  role: Role;
};

/**
 * Usuario logueado y activo, o null. El JWT se verifica con getClaims(); el rol se lee de la base
 * (no del token) para que un cambio de rol o una baja tengan efecto inmediato. Falla si no se pudo leer.
 */
const readUser = cache(async (): Promise<CurrentUser | null> => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) return null;

  const res = await supabase
    .from("profiles")
    .select("full_name, role, active")
    .eq("id", claims.sub)
    .maybeSingle();
  const profile = dataOrThrow(res, "el usuario");
  if (!profile?.active) return null;

  return {
    id: claims.sub,
    email: typeof claims.email === "string" ? claims.email : null,
    fullName: profile.full_name || (typeof claims.email === "string" ? claims.email : "Usuario"),
    role: profile.role as Role,
  };
});

/** Para Server Actions: el usuario, o null si no hay sesión o no se pudo comprobar (el formulario sigue en pantalla). */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  try {
    return await readUser();
  } catch (error) {
    console.error("No se pudo comprobar el usuario", error);
    return null;
  }
}

/** Para páginas del panel: cualquier personal activo. Un corte de conexión no manda al login: falla y se reintenta. */
export async function requireStaff(): Promise<CurrentUser> {
  const user = await readUser();
  if (!user) redirect("/admin/login?error=sin-acceso");
  return user;
}

/** Para páginas del panel que solo ve el admin. El empleado vuelve a su pantalla de inicio (Nueva venta). */
export async function requireAdmin(): Promise<CurrentUser> {
  const user = await requireStaff();
  if (user.role !== "admin") redirect(homeFor(user.role));
  return user;
}

/** Para Server Actions: no redirige, devuelve null si no corresponde para poder responder con un error. */
export async function getAdminOrNull(): Promise<CurrentUser | null> {
  const user = await getCurrentUser();
  return user?.role === "admin" ? user : null;
}
