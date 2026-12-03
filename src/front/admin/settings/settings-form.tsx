"use client";

import { useState, useTransition } from "react";
import { saveStoreSettingsAction } from "@/back/admin/settings/actions";
import { Button } from "@/front/shared/ui/button";
import { Field, TextField, inputClass, inputErrorClass } from "@/front/shared/ui/field";
import { fieldErrors } from "@/shared/schemas/product";
import { storeSettingsSchema, type StoreSettingsInput } from "@/shared/schemas/settings";
import { HeroVideoField, HomeTextsFields, LogoField } from "./web-media-fields";

/** Campos de texto simples (los de logo, video y textos de la web tienen su propio control). */
type Key = Exclude<keyof StoreSettingsInput, "homeTexts" | "logo" | "heroVideo">;

const SECTIONS: { title: string; description: string; fields: { key: Key; label: string; placeholder?: string; type?: string }[] }[] = [
  {
    title: "El local",
    description: "Se muestran en el encabezado y el pie de la web.",
    fields: [
      { key: "name", label: "Nombre *", placeholder: "El Mate" },
      { key: "tagline", label: "Frase corta", placeholder: "Todo para tu ronda de mate" },
    ],
  },
  {
    title: "Pedidos y contacto",
    description: "El WhatsApp es el número al que llegan los pedidos del carrito. Sin WhatsApp, la web no puede enviar pedidos.",
    fields: [
      { key: "whatsappNumber", label: "WhatsApp para pedidos", placeholder: "+54 9 11 5555-1234", type: "tel" },
      { key: "phone", label: "Teléfono", placeholder: "011 4444-5555", type: "tel" },
      { key: "address", label: "Dirección", placeholder: "Calle 123, Ciudad" },
    ],
  },
  {
    title: "Redes",
    description: "Pegá el link completo del perfil de Instagram.",
    fields: [
      { key: "instagramUrl", label: "Instagram", placeholder: "https://instagram.com/elmate", type: "url" },
    ],
  },
  {
    title: "Horarios",
    description: "Dejá vacío el día que no abren.",
    fields: [
      { key: "hoursWeekdays", label: "Lunes a viernes", placeholder: "9 a 19 h" },
      { key: "hoursSaturday", label: "Sábados", placeholder: "9 a 13 h" },
      { key: "hoursSunday", label: "Domingos", placeholder: "" },
    ],
  },
];

/**
 * `instagram`: la tarjeta de "Instagram conectado" (va antes de los links manuales).
 * `instagramConnected`: con la API conectada, los links pasan a ser solo el respaldo.
 */
export function SettingsForm({
  initial,
  instagram,
  instagramConnected = false,
}: {
  initial: StoreSettingsInput;
  instagram?: React.ReactNode;
  instagramConnected?: boolean;
}) {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(undefined);
    const checked = storeSettingsSchema.safeParse(values);
    if (!checked.success) {
      setErrors(fieldErrors(checked.error));
      queueMicrotask(() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setErrors({});
    startTransition(async () => {
      const res = await saveStoreSettingsAction(values);
      if (!res.ok) {
        setErrors(res.fieldErrors ?? {});
        setMessage({ ok: false, text: res.error });
        return;
      }
      setMessage({ ok: true, text: "Datos guardados. La web ya los muestra." });
    });
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-6 pb-10">
      <header>
        <h1 className="font-display text-2xl font-bold">Datos del local</h1>
        <p className="mt-1 text-sm text-muted">Lo que ven los clientes en la web: logo, textos, video de portada, contacto, redes, horarios y el WhatsApp de pedidos.</p>
      </header>

      <section className="rounded-[var(--radius-card)] bg-surface p-6 shadow-sm">
        <h2 className="font-display text-lg font-bold">Logo</h2>
        <p className="mb-4 mt-0.5 text-sm text-muted">Se muestra en el encabezado y el pie de la web, y en el menú del panel.</p>
        <LogoField value={values.logo} onChange={(logo) => setValues((v) => ({ ...v, logo }))} />
        {errors.logo && <p role="alert" className="mt-2 text-xs font-medium text-danger">{errors.logo}</p>}
      </section>

      <section className="rounded-[var(--radius-card)] bg-surface p-6 shadow-sm">
        <h2 className="font-display text-lg font-bold">Video de la portada</h2>
        <p className="mb-4 mt-0.5 text-sm text-muted">Reemplaza la animación del termo en la portada de la web.</p>
        <HeroVideoField value={values.heroVideo} onChange={(heroVideo) => setValues((v) => ({ ...v, heroVideo }))} />
        {errors.heroVideo && <p role="alert" className="mt-2 text-xs font-medium text-danger">{errors.heroVideo}</p>}
      </section>

      <section className="rounded-[var(--radius-card)] bg-surface p-6 shadow-sm">
        <h2 className="font-display text-lg font-bold">Textos de la web</h2>
        <p className="mb-4 mt-0.5 text-sm text-muted">
          Cada campo muestra en gris el texto que hoy se ve en la home. Escribí uno nuevo para reemplazarlo; vacío vuelve al original.
        </p>
        <HomeTextsFields value={values.homeTexts} errors={errors} onChange={(homeTexts) => setValues((v) => ({ ...v, homeTexts }))} />
        {errors.homeTexts && <p role="alert" className="mt-2 text-xs font-medium text-danger">{errors.homeTexts}</p>}
      </section>

      {SECTIONS.map((section) => (
        <section key={section.title} className="rounded-[var(--radius-card)] bg-surface p-6 shadow-sm">
          <h2 className="font-display text-lg font-bold">{section.title}</h2>
          <p className="mb-4 mt-0.5 text-sm text-muted">{section.description}</p>
          <div className="grid gap-4 md:grid-cols-2">
            {section.fields.map((f) => (
              <TextField
                key={f.key}
                id={`settings-${f.key}`}
                label={f.label}
                type={f.type ?? "text"}
                placeholder={f.placeholder}
                value={values[f.key]}
                error={errors[f.key]}
                onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
              />
            ))}
          </div>
        </section>
      ))}

      {instagram}

      <section className="rounded-[var(--radius-card)] bg-surface p-6 shadow-sm">
        <h2 className="font-display text-lg font-bold">{instagramConnected ? "Publicaciones de respaldo" : "Publicaciones de Instagram"}</h2>
        <p className="mb-4 mt-0.5 text-sm text-muted">
          {instagramConnected
            ? "Instagram está conectado: la home muestra sola las últimas publicaciones. Estos links solo se usan si la conexión falla."
            : "Pegá el link de cada publicación o reel, uno por línea (hasta 6, la más nueva primero). La web los muestra en la home sin que cargues nada más."}
        </p>
        <Field label="Links de las publicaciones" htmlFor="settings-instagramPosts" error={errors.instagramPosts} hint="Ej: https://www.instagram.com/p/AbCdEfGhIjK/">
          <textarea
            id="settings-instagramPosts"
            rows={6}
            value={values.instagramPosts}
            placeholder={"https://www.instagram.com/p/…\nhttps://www.instagram.com/reel/…"}
            aria-invalid={Boolean(errors.instagramPosts)}
            aria-describedby={errors.instagramPosts ? "settings-instagramPosts-error" : undefined}
            onChange={(e) => setValues((v) => ({ ...v, instagramPosts: e.target.value }))}
            className={`${inputClass} font-mono ${errors.instagramPosts ? inputErrorClass : ""}`}
          />
        </Field>
      </section>

      <div className="flex flex-wrap items-center justify-end gap-3">
        {message && (
          <p role={message.ok ? "status" : "alert"} className={`text-sm font-semibold ${message.ok ? "text-success" : "text-danger"}`}>
            {message.text}
          </p>
        )}
        <Button type="submit" disabled={pending}>
          {pending ? "Guardando…" : "Guardar cambios"}
        </Button>
      </div>
    </form>
  );
}
