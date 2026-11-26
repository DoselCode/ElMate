import type { CartItem } from "./types";

/** Operaciones del carrito. Funciones puras: el estado (y su guardado en el navegador) vive en el front. */

export const MAX_QUANTITY = 99;
/** Largo máximo del detalle que escribe el cliente. */
export const MAX_NOTE = 200;
/** Líneas distintas que puede tener el carrito (y variantes que se revisan de una vez contra el catálogo). */
export const MAX_LINES = 50;

const clamp = (n: number, max = MAX_QUANTITY) => Math.max(1, Math.min(max, MAX_QUANTITY, Math.floor(n)));

/** Un precio que se puede mostrar y mandar: número finito y mayor que cero. */
const isPrice = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;

/** Cuánto hay de una variante en el carrito, sumando todas sus líneas (con distintos detalles). */
export function variantQuantity(items: CartItem[], variantId: string, exceptKey?: string): number {
  return items.reduce((n, i) => (i.variantId === variantId && lineKey(i) !== exceptKey ? n + i.quantity : n), 0);
}

/**
 * Cuánto más se puede sumar de una variante: su tope por stock (o MAX_QUANTITY) menos lo que ya está
 * en el carrito. `exceptKey` deja afuera una línea (la que se está editando).
 */
export function remainingFor(items: CartItem[], variantId: string, max: number | null | undefined, exceptKey?: string): number {
  return Math.max(0, Math.min(max ?? MAX_QUANTITY, MAX_QUANTITY) - variantQuantity(items, variantId, exceptKey));
}

/** Identifica una línea del carrito: la variante y, si la personalizó, su detalle (mismo mate con otro grabado = otra línea). */
export const lineKey = (i: Pick<CartItem, "variantId" | "note">): string => (i.note ? `${i.variantId}::${i.note}` : i.variantId);

/**
 * Agrega una variante; si ya estaba, suma la cantidad y toma los datos de ahora (precio, foto, tope),
 * no los de la primera vez. Nunca pasa del tope por stock de la variante.
 */
export function addItem(items: CartItem[], item: Omit<CartItem, "quantity">, quantity = 1): CartItem[] {
  if (!isPrice(item.price)) return items;
  const key = lineKey(item);
  const existing = items.find((i) => lineKey(i) === key);
  if (!existing && items.length >= MAX_LINES) return items;
  const max = item.max ?? existing?.max;
  const room = remainingFor(items, item.variantId, max, key);
  if (room <= 0) return items;
  if (existing) {
    return items.map((i) => (i === existing ? { ...i, ...item, ...withMax(max), quantity: clamp(i.quantity + quantity, room) } : i));
  }
  return [...items, { ...item, quantity: clamp(quantity, room) }];
}

export function setQuantity(items: CartItem[], key: string, quantity: number): CartItem[] {
  if (quantity < 1) return removeItem(items, key);
  return items.map((i) => (lineKey(i) === key ? { ...i, quantity: clamp(quantity, Math.max(1, remainingFor(items, i.variantId, i.max, key))) } : i));
}

const withMax = (max: number | undefined) => (max !== undefined ? { max } : {});

export function removeItem(items: CartItem[], key: string): CartItem[] {
  return items.filter((i) => lineKey(i) !== key);
}

export function cartCount(items: CartItem[]): number {
  return items.reduce((n, i) => n + i.quantity, 0);
}

export function cartTotal(items: CartItem[]): number {
  return items.reduce((sum, i) => sum + i.price * i.quantity, 0);
}

/** Valida lo leído del navegador (puede venir corrupto, adulterado o de una versión vieja): descarta lo inválido. */
export function sanitizeCart(raw: unknown): CartItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (i): i is CartItem =>
        typeof i === "object" &&
        i !== null &&
        typeof i.variantId === "string" &&
        typeof i.productId === "string" &&
        typeof i.slug === "string" &&
        typeof i.name === "string" &&
        typeof i.variantLabel === "string" &&
        isPrice(i.price) &&
        typeof i.quantity === "number" &&
        Number.isFinite(i.quantity) &&
        i.quantity >= 1,
    )
    .slice(0, MAX_LINES)
    .map((i) => {
      const { note, max, ...rest } = i;
      const clean = typeof note === "string" ? note.trim().slice(0, MAX_NOTE) : "";
      const cap = typeof max === "number" && Number.isInteger(max) && max >= 1 ? Math.min(max, MAX_QUANTITY) : undefined;
      return {
        ...rest,
        quantity: clamp(i.quantity, cap),
        image: typeof i.image === "string" ? i.image : null,
        ...(clean ? { note: clean } : {}),
        ...withMax(cap),
      };
    });
}

// ---- Revisión contra el catálogo -----------------------------------------------------------

/**
 * Lo que el catálogo dice hoy de una variante del carrito (respuesta de POST /api/carrito).
 * No disponible: ya no existe, se ocultó o archivó, no tiene stock o no tiene precio.
 */
export type VariantCheck =
  | { variantId: string; available: false }
  | {
      variantId: string;
      available: true;
      productId: string;
      slug: string;
      name: string;
      variantLabel: string;
      /** Precio de hoy, con la promoción vigente si tiene. */
      price: number;
      image: string | null;
      /** Tope por stock (1..99); null = no lleva control de stock. */
      max: number | null;
    };

export type CartReconcile = {
  items: CartItem[];
  /** Cambió el precio o la cantidad de alguna línea. */
  changed: boolean;
  /** Nombres de las líneas que salieron porque ya no se pueden pedir. */
  removed: string[];
};

const isMax = (n: unknown): n is number | null => n === null || (typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= MAX_QUANTITY);

/** Una variante disponible con datos que se pueden usar; cualquier otra cosa cuenta como no disponible. */
function isAvailable(c: VariantCheck | undefined): c is Extract<VariantCheck, { available: true }> {
  return (
    c?.available === true &&
    typeof c.productId === "string" &&
    typeof c.slug === "string" &&
    typeof c.name === "string" &&
    typeof c.variantLabel === "string" &&
    isPrice(c.price) &&
    (c.image === null || typeof c.image === "string") &&
    isMax(c.max)
  );
}

/**
 * Lee la respuesta del servidor para las variantes pedidas. Una variante que falta o viene con datos
 * inválidos cuenta como no disponible. null si la respuesta no tiene la forma esperada.
 */
export function readVariantChecks(raw: unknown, requested: string[]): Record<string, VariantCheck> | null {
  const list = (raw as { variants?: unknown } | null)?.variants;
  if (!Array.isArray(list)) return null;
  const byId = new Map<string, VariantCheck>();
  for (const c of list as VariantCheck[]) if (isAvailable(c)) byId.set(c.variantId, c);
  return Object.fromEntries(requested.map((id) => [id, byId.get(id) ?? { variantId: id, available: false as const }]));
}

/**
 * Pone el carrito al día con el catálogo: precio, nombre, foto y tope de hoy; la cantidad se corta en
 * el tope (entre todas las líneas de la variante) y sale lo que ya no se puede pedir. Las líneas de
 * variantes que no están en `checks` (todavía sin revisar) quedan como estaban.
 * Si nada cambió devuelve el mismo arreglo.
 */
export function reconcileCart(items: CartItem[], checks: Record<string, VariantCheck>): CartReconcile {
  const used = new Map<string, number>();
  const out: CartItem[] = [];
  const removed: string[] = [];
  let changed = false;
  let touched = false;

  for (const line of items) {
    const check = checks[line.variantId];
    const taken = used.get(line.variantId) ?? 0;
    if (!check) {
      used.set(line.variantId, taken + line.quantity);
      out.push(line);
      continue;
    }
    const room = isAvailable(check) ? Math.min(check.max ?? MAX_QUANTITY, MAX_QUANTITY) - taken : 0;
    if (!isAvailable(check) || room <= 0) {
      removed.push(line.name);
      touched = true;
      continue;
    }
    const quantity = clamp(line.quantity, room);
    used.set(line.variantId, taken + quantity);
    const next: CartItem = {
      ...line,
      productId: check.productId,
      slug: check.slug,
      name: check.name,
      variantLabel: check.variantLabel,
      price: check.price,
      image: check.image,
      quantity,
    };
    // Sin control de stock no lleva tope propio (vale MAX_QUANTITY)
    if (check.max !== null) next.max = check.max;
    else delete next.max;
    if (next.price !== line.price || next.quantity !== line.quantity) changed = true;
    if (sameLine(next, line)) out.push(line);
    else {
      touched = true;
      out.push(next);
    }
  }
  return { items: touched ? out : items, changed, removed };
}

const LINE_FIELDS = ["variantId", "productId", "slug", "name", "variantLabel", "price", "image", "quantity", "note", "max"] as const;
const sameLine = (a: CartItem, b: CartItem) => LINE_FIELDS.every((f) => a[f] === b[f]);
