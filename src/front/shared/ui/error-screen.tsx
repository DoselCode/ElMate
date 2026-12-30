"use client";

import { Button } from "./button";

/** Lo que se ve cuando una página no pudo cargar (la usan los error.tsx de la web y del panel). */
export function ErrorScreen({ text, retry }: { text: string; retry: () => void }) {
  return (
    <div role="alert" className="mx-auto flex max-w-lg flex-col items-center gap-4 px-4 py-24 text-center">
      <h1 className="font-display text-3xl font-bold">No pudimos cargar esta página</h1>
      <p className="text-muted">{text}</p>
      <Button onClick={() => retry()}>Reintentar</Button>
    </div>
  );
}
