"use client";

import { useState } from "react";
import { CheckCircle, ShoppingCartSimple, XCircle } from "@phosphor-icons/react";
import type { PublicPaymentMethod, PublicProduct, PublicVariant } from "@/shared/types";
import { MAX_NOTE, remainingFor, variantQuantity } from "@/shared/cart";
import { inputClass } from "@/front/shared/ui/field";
import { QuantityStepper } from "../cart/cart-drawer";
import { useCart } from "../cart/cart-provider";
import { formatMoney } from "@/shared/format";
import { applyAdjustment, discountPct } from "@/shared/pricing";
import { DiscountBadge, Price } from "../catalog/price";
import { useSelectedImage } from "./selected-image";

/**
 * Elección de variante (una fila de botones por opción: Color, Tamaño…), cantidad y "Agregar al carrito".
 * Un valor se ve tachado si con lo ya elegido no existe esa combinación.
 */
export function VariantPicker({
  product,
  variants,
  paymentMethods,
}: {
  product: PublicProduct;
  variants: PublicVariant[];
  paymentMethods: PublicPaymentMethod[];
}) {
  const { add, items, open } = useCart();
  const { setImage } = useSelectedImage();
  const options = product.option_names;
  const initial = variants.find((v) => v.in_stock) ?? variants[0];
  const [selected, setSelected] = useState<Record<string, string>>(initial?.attributes ?? {});
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState(false);
  const label = product.customization_label;

  const matches = (v: PublicVariant, sel: Record<string, string>) => options.every((o) => v.attributes[o] === sel[o]);
  const variant = variants.find((v) => matches(v, selected)) ?? null;

  if (!initial) {
    return <p className="mt-6 rounded-xl bg-warning-soft p-4 text-base text-warning">Este producto no está disponible por ahora.</p>;
  }

  const valuesOf = (option: string) => [...new Set(variants.map((v) => v.attributes[option]).filter(Boolean))];
  const exists = (option: string, value: string) => variants.some((v) => matches(v, { ...selected, [option]: value }));

  function choose(option: string, value: string) {
    let next = { ...selected, [option]: value };
    // Si la combinación no existe, salta a la primera variante con ese valor
    if (!variants.some((v) => matches(v, next))) {
      const fallback = variants.find((v) => v.attributes[option] === value);
      if (fallback) next = fallback.attributes;
    }
    setSelected(next);
    // La galería muestra la foto de la variante elegida; sin foto propia, vuelve a la del producto
    // (si no, quedaba la de la variante elegida antes)
    const picked = variants.find((v) => matches(v, next));
    if (picked) setImage(picked.image ?? product.images[0] ?? null);
  }

  const shown = variant ?? initial;

  // Tope de la cantidad: el stock de la variante menos lo que ya está en el carrito (nunca ilimitado)
  const inCart = variant ? variantQuantity(items, variant.id) : 0;
  const remaining = variant?.in_stock ? remainingFor(items, variant.id, variant.max_quantity) : 0;
  const qty = Math.max(1, Math.min(quantity, remaining));
  const atLimit = variant?.in_stock && remaining > 0 && qty >= remaining && typeof variant.max_quantity === "number";

  return (
    <div className="mt-6 space-y-6">
      <div className="flex items-center gap-3">
        <Price price={shown.price} compareAt={shown.compare_at_price} size="lg" perKg={product.unit === "kg"} />
        <DiscountBadge pct={discountPct(shown.price, shown.compare_at_price)} />
      </div>
      <PaymentPrices price={shown.price} methods={paymentMethods} />

      {options.map((option) => (
        <fieldset key={option}>
          <legend className="mb-2 text-base font-bold">
            {option}: <span className="font-semibold text-muted">{selected[option]}</span>
          </legend>
          <div className="flex flex-wrap gap-2">
            {valuesOf(option).map((value) => {
              const active = selected[option] === value;
              return (
                <button
                  key={value}
                  type="button"
                  onClick={() => choose(option, value)}
                  aria-pressed={active}
                  className={`cursor-pointer rounded-full border-2 px-5 py-2.5 text-base font-bold transition-colors ${
                    active
                      ? "border-primary bg-primary text-white"
                      : "border-border-strong bg-surface hover:border-primary hover:text-primary"
                  } ${exists(option, value) ? "" : "line-through opacity-60"}`}
                >
                  {value}
                </button>
              );
            })}
          </div>
        </fieldset>
      ))}

      {variant?.in_stock ? (
        <p className="flex items-center gap-2 text-base font-bold text-success">
          <CheckCircle size={18} weight="fill" aria-hidden /> Hay stock
        </p>
      ) : (
        <p className="flex items-center gap-2 text-base font-bold text-danger">
          <XCircle size={18} weight="fill" aria-hidden /> {variant ? "Sin stock en esta opción" : "Esa combinación no está disponible"}
        </p>
      )}

      {label && (
        <div>
          <label htmlFor="customization" className="mb-2 block text-base font-bold">
            {label}
          </label>
          <textarea
            id="customization"
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              setNoteError(false);
            }}
            maxLength={MAX_NOTE}
            rows={2}
            aria-invalid={noteError || undefined}
            placeholder="Escribilo acá, tal cual lo querés"
            className={inputClass}
          />
          <p className={`mt-1 text-sm ${noteError ? "font-semibold text-danger" : "text-muted"}`}>
            {noteError ? "Completá este detalle para agregarlo al pedido." : "Te lo confirmamos por WhatsApp antes de hacerlo."}
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <QuantityStepper value={qty} onChange={(q) => setQuantity(Math.max(1, Math.min(q, remaining)))} label={product.name} max={Math.max(1, remaining)} />
        <button
          type="button"
          disabled={!variant?.in_stock || remaining <= 0}
          onClick={() => {
            if (!variant) return;
            if (label && !note.trim()) return setNoteError(true);
            add(
              {
                variantId: variant.id,
                productId: product.id,
                slug: product.slug,
                name: product.name,
                variantLabel: variant.label,
                price: variant.price,
                image: variant.image ?? product.images[0] ?? null,
                ...(label ? { note: note.trim() } : {}),
                ...(typeof variant.max_quantity === "number" ? { max: variant.max_quantity } : {}),
              },
              qty,
            );
            setQuantity(1);
          }}
          className="inline-flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 font-bold text-white transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none"
        >
          <ShoppingCartSimple size={20} weight="bold" aria-hidden /> Agregar al carrito
        </button>
      </div>
      {variant?.in_stock && remaining <= 0 ? (
        <p role="status" className="-mt-3 text-sm font-semibold text-warning">
          Ya tenés en el carrito todo el stock disponible de esta opción ({inCart}).{" "}
          <button type="button" onClick={open} className="cursor-pointer underline underline-offset-2 hover:text-primary">
            Ver carrito
          </button>
        </p>
      ) : atLimit ? (
        <p role="status" className="-mt-3 text-sm text-muted">
          {inCart > 0 ? `Es lo máximo que podés sumar: ya tenés ${inCart} en el carrito.` : "Es todo el stock disponible de esta opción."}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Precio según cómo pagás: las formas de pago con el mismo ajuste se agrupan
 * ("Transferencia o Débito"). Solo si hay alguna con descuento o recargo.
 */
function PaymentPrices({ price, methods }: { price: number; methods: PublicPaymentMethod[] }) {
  if (!methods.some((m) => m.adjustment_pct !== 0)) return null;
  const groups = new Map<number, string[]>();
  for (const m of [...methods].sort((a, b) => a.adjustment_pct - b.adjustment_pct)) {
    groups.set(m.adjustment_pct, [...(groups.get(m.adjustment_pct) ?? []), m.name]);
  }
  return (
    <ul aria-label="Precio según la forma de pago" className="-mt-2 space-y-1 text-base">
      {[...groups].map(([pct, names]) => (
        <li key={pct} className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-bold tabular-nums">{formatMoney(applyAdjustment(price, pct))}</span>
          <span className="text-muted">
            {names.length > 1 ? `${names.slice(0, -1).join(", ")} o ${names[names.length - 1]}` : names[0]}
            {pct < 0 && <span className="ml-1 font-semibold text-primary">{Math.abs(pct)}% off</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
