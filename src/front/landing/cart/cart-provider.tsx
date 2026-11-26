"use client";

import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { addItem, cartCount, cartTotal, readVariantChecks, reconcileCart, removeItem, sanitizeCart, setQuantity, type VariantCheck } from "@/shared/cart";
import type { CartItem } from "@/shared/types";

/**
 * Estado del carrito, guardado en el navegador del visitante (localStorage): sobrevive a recargas y
 * se sincroniza entre pestañas. El pedido se envía por WhatsApp.
 * Lo guardado puede estar viejo o adulterado, así que precio, stock y disponibilidad se confirman con
 * el catálogo (POST /api/carrito): lo que se muestra y se manda sale de esa revisión.
 */

const STORAGE_KEY = "elmate-cart-v1";
const EMPTY: CartItem[] = [];

// ---- Store externo (localStorage) ----------------------------------------------------------
let cache: CartItem[] | null = null;
const listeners = new Set<() => void>();

function readCart(): CartItem[] {
  if (cache === null) {
    try {
      cache = sanitizeCart(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]"));
    } catch {
      cache = EMPTY; // navegación privada o almacenamiento bloqueado: funciona igual, sin guardarse
    }
  }
  return cache;
}

function writeCart(update: (items: CartItem[]) => CartItem[]) {
  const prev = readCart();
  const next = update(prev);
  if (next === prev) return;
  cache = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // idem: sin almacenamiento disponible
  }
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Otra pestaña cambió el carrito: se vuelve a leer
  const onStorage = (e: StorageEvent) => {
    if (e.key !== STORAGE_KEY) return;
    cache = null;
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

// ---- Revisión contra el catálogo -----------------------------------------------------------
/** Qué cambió en la última revisión, para avisarle al cliente en el carrito. */
export type CartNotice = { changed: boolean; removed: string[] };

type Revision = {
  /** Lo que dijo el catálogo de cada variante en la última revisión. */
  checks: Record<string, VariantCheck>;
  checkedAt: number;
  /** Variantes (cartKey) cuya revisión falló: se sigue con lo guardado, sin reintentar en cada render. */
  failedKey: string | null;
  notice: CartNotice | null;
};

const NO_REVISION: Revision = { checks: {}, checkedAt: 0, failedKey: null, notice: null };
/** Espera antes de consultar: agrupa cambios seguidos (cargar + abrir, sumar varias veces) en una consulta. */
const CHECK_DELAY = 400;
/** Al abrir el carrito se vuelve a confirmar si la última revisión tiene más de un minuto. */
const RECHECK_AFTER = 60_000;
const CHECK_TIMEOUT = 8_000;

let revision = NO_REVISION;
const revisionListeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
let inFlight: AbortController | null = null;

function setRevision(patch: Partial<Revision>) {
  revision = { ...revision, ...patch };
  for (const l of revisionListeners) l();
}

function subscribeRevision(listener: () => void) {
  revisionListeners.add(listener);
  return () => {
    revisionListeners.delete(listener);
  };
}

/** Cada variante del carrito una vez, con su producto. */
function linesToCheck(items: CartItem[]) {
  const byVariant = new Map<string, string>();
  for (const i of items) if (!byVariant.has(i.variantId)) byVariant.set(i.variantId, i.productId);
  return [...byVariant].map(([variantId, productId]) => ({ variantId, productId }));
}

const cartKey = (items: CartItem[]) =>
  linesToCheck(items)
    .map((l) => `${l.variantId}:${l.productId}`)
    .sort()
    .join(",");

/** Agenda una revisión si hay variantes sin revisar o si `opening` y la última quedó vieja. Nada con el carrito vacío. */
function scheduleCheck(opening: boolean) {
  clearTimeout(timer);
  const items = readCart();
  if (items.length === 0) return;
  const unchecked = items.some((i) => !revision.checks[i.variantId]);
  const due = unchecked
    ? opening || revision.failedKey !== cartKey(items) // si ya falló con estas variantes, se reintenta al abrir
    : opening && Date.now() - revision.checkedAt > RECHECK_AFTER;
  if (due) timer = setTimeout(() => void runCheck(), CHECK_DELAY);
}

async function runCheck() {
  const items = readCart();
  const lines = linesToCheck(items);
  if (lines.length === 0) return;
  inFlight?.abort();
  const controller = new AbortController();
  inFlight = controller;
  // Si el servidor no contesta, no se deja el pedido trabado en "Revisando…": cuenta como falla
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, CHECK_TIMEOUT);
  try {
    const res = await fetch("/api/carrito", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: lines }),
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const fresh = readVariantChecks(await res.json(), lines.map((l) => l.variantId));
    if (!fresh) throw new Error("Respuesta inválida");
    const checks = { ...revision.checks, ...fresh };
    // Se guarda ya corregido: lo que salió no vuelve y el precio queda al día para la próxima visita
    const result = reconcileCart(readCart(), checks);
    writeCart(() => result.items);
    const prev = revision.notice;
    const changed = result.changed || result.removed.length > 0;
    setRevision({
      checks,
      checkedAt: Date.now(),
      failedKey: null,
      notice: changed
        ? { changed: result.changed || (prev?.changed ?? false), removed: [...(prev?.removed ?? []), ...result.removed] }
        : prev,
    });
  } catch {
    if (controller.signal.aborted && !timedOut) return; // la reemplazó una revisión más nueva
    // Sin conexión o el servidor no pudo: se sigue con lo guardado (ya validado: precio > 0, cantidad ≥ 1)
    setRevision({ failedKey: cartKey(items) });
  } finally {
    clearTimeout(timeout);
    if (inFlight === controller) inFlight = null;
  }
}

/** Al volver a agregar una variante se la revisa de nuevo (puede haber vuelto el stock, o cambiado el precio). */
function forgetCheck(variantId: string) {
  if (!(variantId in revision.checks)) return;
  const checks = { ...revision.checks };
  delete checks[variantId];
  setRevision({ checks });
}

// ---- Contexto ------------------------------------------------------------------------------
type CartContextValue = {
  /** Lo guardado, con precio, stock y disponibilidad de la última revisión del catálogo. */
  items: CartItem[];
  count: number;
  total: number;
  /** Hay líneas todavía sin confirmar con el catálogo: el pedido no se puede enviar hasta que termine. */
  checking: boolean;
  /** No se pudo confirmar con el catálogo (sin conexión): se usa lo guardado. */
  unverified: boolean;
  /** Qué cambió en la última revisión (precios, stock, productos que salieron). */
  notice: CartNotice | null;
  isOpen: boolean;
  open: () => void;
  close: () => void;
  add: (item: Omit<CartItem, "quantity">, quantity?: number) => void;
  /** `key` es lineKey() del ítem (variante + detalle). */
  setQty: (key: string, quantity: number) => void;
  remove: (key: string) => void;
  clear: () => void;
};

const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  // En el servidor (y en la primera pintada) el carrito está vacío; después se lee del navegador
  const stored = useSyncExternalStore(subscribe, readCart, () => EMPTY);
  const rev = useSyncExternalStore(subscribeRevision, () => revision, () => NO_REVISION);
  const [isOpen, setIsOpen] = useState(false);
  const key = cartKey(stored);

  // Al cargar, cuando cambian las variantes del carrito y al abrirlo: se confirma con el catálogo
  useEffect(() => scheduleCheck(isOpen), [key, isOpen]);

  const value = useMemo<CartContextValue>(() => {
    const { items } = reconcileCart(stored, rev.checks);
    const pending = stored.some((i) => !rev.checks[i.variantId]);
    const failed = rev.failedKey === key;
    return {
      items,
      count: cartCount(items),
      total: cartTotal(items),
      checking: pending && !failed,
      unverified: pending && failed,
      notice: rev.notice,
      isOpen,
      open: () => setIsOpen(true),
      close: () => {
        setIsOpen(false);
        if (revision.notice) setRevision({ notice: null }); // el aviso se vio: al cerrar se descarta
      },
      add: (item, quantity = 1) => {
        forgetCheck(item.variantId);
        writeCart((prev) => addItem(prev, item, quantity));
        setIsOpen(true);
      },
      setQty: (key, quantity) => writeCart((prev) => setQuantity(prev, key, quantity)),
      remove: (key) => writeCart((prev) => removeItem(prev, key)),
      clear: () => writeCart(() => EMPTY),
    };
  }, [stored, rev, key, isOpen]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart tiene que usarse dentro de <CartProvider>");
  return ctx;
}
