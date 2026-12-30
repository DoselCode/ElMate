"use client";

import { ErrorScreen } from "@/front/shared/ui/error-screen";

/** Fallas del marco de la web o del panel (menú, sesión), que los error.tsx de adentro no atrapan. */
export default function RootError({ retry }: { error: unknown; retry: () => void }) {
  return <ErrorScreen text="Es un problema momentáneo. Probá de nuevo en unos segundos." retry={retry} />;
}
