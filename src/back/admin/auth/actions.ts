"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import * as z from "zod";
import { createClient } from "@/back/shared/supabase/server";
import { checkLogin, ipFrom, recordLoginFailure, recordLoginSuccess } from "@/shared/rate-limit";

/** Login y logout del panel (Server Actions). */

const credentials = z.object({
  email: z.email({ error: "Ingresá un email válido" }).trim(),
  password: z.string().min(1, { error: "Ingresá tu contraseña" }),
});

export type LoginState = { error?: string; email?: string } | undefined;

export async function signInAction(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "");
  const parsed = credentials.safeParse({ email, password: formData.get("password") });
  if (!parsed.success) return { error: parsed.error.issues[0].message, email };

  // Frena la fuerza bruta por IP y por cuenta; solo los fallos bloquean la cuenta (ver checkLogin)
  const ip = ipFrom(await headers());
  if (!checkLogin(parsed.data.email, ip).ok) {
    return { error: "Demasiados intentos. Esperá unos minutos y probá de nuevo.", email };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  // Mensaje único: no revela si el email existe
  if (error) {
    recordLoginFailure(parsed.data.email, ip);
    return { error: "Email o contraseña incorrectos", email };
  }
  recordLoginSuccess(parsed.data.email, ip);

  // /admin manda a cada rol a su pantalla de inicio
  redirect("/admin");
}

export async function signOutAction() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/admin/login");
}
