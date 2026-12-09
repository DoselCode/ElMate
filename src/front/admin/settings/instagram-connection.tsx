"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { CheckCircle, InstagramLogo, Warning } from "@phosphor-icons/react";
import { connectInstagramAction, disconnectInstagramAction } from "@/back/admin/settings/actions";
import type { InstagramStatus } from "@/back/admin/settings/queries";
import { Button } from "@/front/shared/ui/button";
import { inputClass } from "@/front/shared/ui/field";

const date = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Argentina/Buenos_Aires" });

/**
 * "Instagram conectado": con la cuenta conectada por la API, la home muestra sola las últimas publicaciones.
 * Va adentro del formulario de "Datos del local", así que no usa un <form> propio (no se pueden anidar):
 * los botones son type="button" y Enter en el campo conecta sin guardar el resto.
 */
export function InstagramConnection({ status }: { status: InstagramStatus }) {
  const router = useRouter();
  const [token, setToken] = useState("");
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [pending, startTransition] = useTransition();

  function connect() {
    setMessage(undefined);
    startTransition(async () => {
      const res = await connectInstagramAction(token);
      if (!res.ok) {
        setMessage({ ok: false, text: res.error });
        return;
      }
      setToken("");
      setEditing(false);
      setMessage({ ok: true, text: `Listo: Instagram conectado${res.username ? ` como @${res.username}` : ""}. La web ya muestra las publicaciones.` });
      router.refresh();
    });
  }

  function disconnect() {
    if (!window.confirm("¿Desconectar Instagram? La web vuelve a mostrar los links pegados abajo.")) return;
    setMessage(undefined);
    startTransition(async () => {
      const res = await disconnectInstagramAction();
      setMessage(res.ok ? { ok: true, text: "Instagram desconectado." } : { ok: false, text: res.error });
      if (res.ok) router.refresh();
    });
  }

  const tokenField = (
    <div className="mt-4 flex flex-wrap items-end gap-2">
      <div className="min-w-64 flex-1">
        <label htmlFor="instagram-token" className="mb-1 block text-sm font-semibold">Token de acceso de Instagram</label>
        <input
          id="instagram-token"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={token}
          placeholder="IGAA…"
          onChange={(e) => setToken(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault(); // no guardar el formulario de "Datos del local"
              if (token.trim()) connect();
            }
          }}
          className={`${inputClass} font-mono`}
        />
      </div>
      <Button onClick={connect} disabled={pending || !token.trim()}>
        {pending ? "Conectando…" : "Conectar"}
      </Button>
    </div>
  );

  return (
    <section className="rounded-[var(--radius-card)] bg-surface p-6 shadow-sm">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <InstagramLogo size={22} className="text-primary" aria-hidden /> Instagram conectado
      </h2>
      <p className="mt-0.5 text-sm text-muted">
        Con la cuenta conectada, la home muestra sola las últimas 6 publicaciones, siempre actualizadas. No hace falta pegar links.
      </p>

      {status.state === "unavailable" && (
        <p className="mt-4 rounded-xl bg-warning-soft px-4 py-3 text-sm text-warning">
          Para conectar Instagram falta configurar la clave de servicio de Supabase en el servidor
          (<code className="font-mono">SUPABASE_SERVICE_ROLE_KEY</code>) y aplicar la migración de Instagram. Mientras tanto, la web usa los links de abajo.
        </p>
      )}

      {status.state === "disconnected" && (
        <>
          <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-muted">
            <li>La cuenta de Instagram tiene que ser profesional (de empresa o de creador).</li>
            <li>
              En Meta for Developers, en la app: Instagram → Configuración de la API con inicio de sesión unificado → Crear nueva
              configuración, con vencimiento &quot;Nunca&quot;.
            </li>
            <li>En &quot;Generar tokens de acceso&quot;, tocá Generar token en la fila de la cuenta del local.</li>
            <li>Copiá el token y pegalo acá. Con vencimiento &quot;Nunca&quot; no hay que volver a cargarlo.</li>
          </ol>
          {tokenField}
        </>
      )}

      {status.state === "connected" && (
        <div className="mt-4 space-y-3">
          {status.working ? (
            <p className="flex flex-wrap items-center gap-2 rounded-xl bg-success-soft px-4 py-3 text-sm font-semibold text-success">
              <CheckCircle size={20} weight="fill" aria-hidden />
              Conectado{status.username ? ` como @${status.username}` : ""}.
              {status.expiresAt && <span className="font-normal">El token vence el {date.format(new Date(status.expiresAt))}.</span>}
            </p>
          ) : (
            <p className="flex items-center gap-2 rounded-xl bg-danger-soft px-4 py-3 text-sm font-semibold text-danger">
              <Warning size={20} weight="fill" aria-hidden />
              El token dejó de funcionar{status.username ? ` (@${status.username})` : ""}. Generá uno nuevo y pegalo acá: mientras tanto, la web usa los links de abajo.
              {status.error ? ` ${status.error}` : ""}
            </p>
          )}
          {(editing || !status.working) && tokenField}
          <div className="flex flex-wrap gap-2">
            {status.working && !editing && (
              <Button variant="secondary" size="sm" onClick={() => setEditing(true)} disabled={pending}>
                Cambiar token
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={disconnect} disabled={pending}>
              Desconectar
            </Button>
          </div>
        </div>
      )}

      {message && (
        <p role={message.ok ? "status" : "alert"} className={`mt-3 text-sm font-semibold ${message.ok ? "text-success" : "text-danger"}`}>
          {message.text}
        </p>
      )}
    </section>
  );
}
