import type { Metadata } from "next";
import { getInstagramStatus, getPaymentMethods, getStoreSettings } from "@/back/admin/settings/queries";
import { InstagramConnection } from "@/front/admin/settings/instagram-connection";
import { PaymentMethodsForm } from "@/front/admin/settings/payment-methods-form";
import { SettingsForm } from "@/front/admin/settings/settings-form";
import { STAGE_2 } from "@/shared/features";

export const metadata: Metadata = { title: "Datos del local" };

export default async function StoreSettingsPage() {
  const [initial, methods, instagram] = await Promise.all([
    getStoreSettings(),
    STAGE_2 ? getPaymentMethods(true) : [],
    getInstagramStatus(),
  ]);
  return (
    <div className="space-y-6">
      <SettingsForm
        initial={initial}
        instagram={<InstagramConnection status={instagram} />}
        instagramConnected={instagram.state === "connected" && instagram.working}
      />
      {/* Las formas de pago se usan al vender: se configuran en la entrega final (shared/features.ts) */}
      {STAGE_2 && (
        <div>
          <PaymentMethodsForm initial={methods} />
        </div>
      )}
    </div>
  );
}
