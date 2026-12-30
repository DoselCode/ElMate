import { requireStaff } from "@/back/admin/auth/session";
import { getStoreInfo } from "@/back/landing/catalog";
import { AdminShell } from "@/front/admin/layout/admin-shell";

export default async function PanelLayout({ children }: LayoutProps<"/admin">) {
  // El logo cargado en "Datos del local" también va en el menú del panel; si no se puede leer, va el de siempre
  const [user, store] = await Promise.all([requireStaff(), getStoreInfo().catch(() => null)]);
  return (
    <AdminShell userName={user.fullName} role={user.role} logo={store?.logo ?? null}>
      {children}
    </AdminShell>
  );
}
