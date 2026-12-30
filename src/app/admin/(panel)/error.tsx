"use client";

import { ErrorScreen } from "@/front/shared/ui/error-screen";

export default function PanelError({ retry }: { error: unknown; retry: () => void }) {
  return <ErrorScreen text="No se pudieron leer los datos. No se perdió nada: revisá la conexión y probá de nuevo." retry={retry} />;
}
