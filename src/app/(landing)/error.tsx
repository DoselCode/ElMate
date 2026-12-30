"use client";

import { ErrorScreen } from "@/front/shared/ui/error-screen";

export default function LandingError({ retry }: { error: unknown; retry: () => void }) {
  return <ErrorScreen text="Es un problema momentáneo. Probá de nuevo en unos segundos." retry={retry} />;
}
