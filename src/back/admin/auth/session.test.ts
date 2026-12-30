import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`);
  },
}));

let profile: { data: unknown; error: unknown };
vi.mock("@/back/shared/supabase/server", () => ({
  createClient: async () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: "u1", email: "a@elmate.test" } } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => profile }) }) }),
  }),
}));

const { getCurrentUser, requireStaff } = await import("./session");

describe("requireStaff", () => {
  it("si no se pudo leer el perfil, falla (se puede reintentar) en lugar de echar al usuario", async () => {
    profile = { data: null, error: { message: "corte" } };
    await expect(requireStaff()).rejects.toThrow("corte");
    // Las acciones no fallan: responden "sin sesión" y el formulario sigue en pantalla
    expect(await getCurrentUser()).toBeNull();
  });

  it("un usuario dado de baja va al login", async () => {
    profile = { data: { full_name: "Ana", role: "empleado", active: false }, error: null };
    await expect(requireStaff()).rejects.toThrow("redirect /admin/login?error=sin-acceso");
  });

  it("el personal activo entra", async () => {
    profile = { data: { full_name: "Ana", role: "empleado", active: true }, error: null };
    expect(await requireStaff()).toMatchObject({ id: "u1", fullName: "Ana", role: "empleado" });
  });
});
