import { describe, expect, it } from "vitest";
import {
  addItem,
  cartCount,
  lineKey,
  cartTotal,
  MAX_LINES,
  MAX_QUANTITY,
  readVariantChecks,
  reconcileCart,
  remainingFor,
  removeItem,
  sanitizeCart,
  setQuantity,
  type VariantCheck,
} from "./cart";
import { buildOrderMessage, normalizeWhatsappNumber, whatsappLink } from "./whatsapp";
import type { CartItem } from "./types";

const mate = { variantId: "v1", productId: "p1", slug: "mate", name: "Mate Imperial", variantLabel: "Negro / Grande", price: 18500, image: null };
const termo = { variantId: "v2", productId: "p2", slug: "termo", name: "Termo 1L", variantLabel: "", price: 42000, image: null };

describe("carrito", () => {
  it("agrega, suma cantidades de la misma variante y calcula totales", () => {
    let items: CartItem[] = [];
    items = addItem(items, mate);
    items = addItem(items, mate, 2);
    items = addItem(items, termo);
    expect(items).toHaveLength(2);
    expect(items[0].quantity).toBe(3);
    expect(cartCount(items)).toBe(4);
    expect(cartTotal(items)).toBe(3 * 18500 + 42000);
  });

  it("limita la cantidad y quita el ítem al bajar de 1", () => {
    let items = addItem([], mate, 500);
    expect(items[0].quantity).toBe(MAX_QUANTITY);
    items = setQuantity(items, "v1", 0);
    expect(items).toEqual([]);
    expect(removeItem(addItem([], termo), "v2")).toEqual([]);
  });

  it("descarta datos corruptos guardados en el navegador", () => {
    expect(sanitizeCart("basura")).toEqual([]);
    expect(sanitizeCart([{ ...mate, quantity: 2 }, { variantId: 3 }, { ...termo, price: "caro", quantity: 1 }])).toEqual([
      { ...mate, quantity: 2 },
    ]);
  });
});

describe("carrito con detalle (grabado)", () => {
  it("la misma variante con distinto detalle son líneas separadas", () => {
    let items: CartItem[] = [];
    items = addItem(items, { ...mate, note: "Para Juan" });
    items = addItem(items, { ...mate, note: "Para Ana" });
    items = addItem(items, { ...mate, note: "Para Juan" });
    items = addItem(items, mate);
    expect(items).toHaveLength(3);
    expect(items[0].quantity).toBe(2);
    expect(lineKey(items[2])).toBe("v1");
    expect(removeItem(items, lineKey(items[0]))).toHaveLength(2);
  });

  it("el detalle viaja en el mensaje de WhatsApp", () => {
    const msg = buildOrderMessage(addItem([], { ...mate, note: "Para Juan" }), { storeName: "ElMate" });
    expect(msg).toContain("✏️ Para Juan");
  });
});

describe("WhatsApp", () => {
  it("normaliza números argentinos cargados de distintas formas", () => {
    expect(normalizeWhatsappNumber("+54 9 11 5555-1234")).toBe("5491155551234");
    expect(normalizeWhatsappNumber("+54 11 5555-1234")).toBe("5491155551234");
    expect(normalizeWhatsappNumber("011 15 5555-1234")).toBe("5491155551234");
    expect(normalizeWhatsappNumber("11 5555-1234")).toBe("5491155551234");
    expect(normalizeWhatsappNumber("0341 15 512-3456")).toBe("5493415123456");
    expect(normalizeWhatsappNumber("3415123456")).toBe("5493415123456");
    expect(normalizeWhatsappNumber("")).toBeNull();
    expect(normalizeWhatsappNumber("1234")).toBeNull();
  });

  it("arma el mensaje del pedido con ítems, total, nombre y nota", () => {
    const items = addItem(addItem([], mate, 2), termo);
    const text = buildOrderMessage(items, { storeName: "El Mate", customerName: " Juan ", notes: "Retiro el sábado" });
    expect(text).toContain("¡Hola El Mate! Quiero hacer este pedido:");
    expect(text).toContain("• 2 × Mate Imperial (Negro / Grande) — $");
    expect(text).toContain("• 1 × Termo 1L — $");
    expect(text).toMatch(/Total estimado: \$\s?79\.000/);
    expect(text).toContain("Nombre: Juan");
    expect(text).toContain("Nota: Retiro el sábado");
    expect(buildOrderMessage(items, { storeName: "El Mate" })).not.toContain("Nombre:");
  });

  it("codifica el texto en el link", () => {
    expect(whatsappLink("5491155551234", "Hola & chau")).toBe("https://wa.me/5491155551234?text=Hola%20%26%20chau");
  });
});

describe("tope por stock", () => {
  const conStock = { ...mate, max: 3 };

  it("no deja sumar más que el stock, aunque se agregue varias veces", () => {
    let items = addItem([], conStock, 2);
    items = addItem(items, conStock, 5);
    expect(items[0].quantity).toBe(3);
    expect(remainingFor(items, "v1", 3)).toBe(0);
    expect(addItem(items, conStock)[0].quantity).toBe(3);
  });

  it("el tope es de la variante: se reparte entre líneas con distinto detalle", () => {
    let items = addItem([], { ...conStock, note: "Juan" }, 2);
    items = addItem(items, { ...conStock, note: "Ana" }, 5);
    expect(items.map((i) => i.quantity)).toEqual([2, 1]);
    items = setQuantity(items, lineKey({ variantId: "v1", note: "Ana" }), 9);
    expect(items[1].quantity).toBe(1);
  });

  it("sin control de stock el tope es el máximo del carrito, y el guardado conserva el tope", () => {
    expect(remainingFor([], "v1", null)).toBe(MAX_QUANTITY);
    expect(sanitizeCart([{ ...conStock, quantity: 8 }])).toEqual([{ ...conStock, quantity: 3 }]);
  });
});

describe("revisión contra el catálogo", () => {
  // Lo que el servidor dice hoy de cada variante (POST /api/carrito)
  const mateHoy: VariantCheck = {
    variantId: "v1",
    available: true,
    productId: "p1",
    slug: "mate",
    name: "Mate Imperial",
    variantLabel: "Negro / Grande",
    price: 18500,
    image: null,
    max: 5,
  };
  const termoHoy: VariantCheck = { ...mateHoy, variantId: "v2", productId: "p2", slug: "termo", name: "Termo 1L", variantLabel: "", price: 42000, max: null };
  const checks = (...list: VariantCheck[]) => Object.fromEntries(list.map((c) => [c.variantId, c]));

  it("un precio adulterado (1 o negativo) se reemplaza por el del catálogo", () => {
    const tampered: CartItem[] = [
      { ...mate, price: 1, quantity: 2 },
      { ...termo, price: -5000, quantity: 1 },
    ];
    const r = reconcileCart(tampered, checks(mateHoy, termoHoy));
    expect(r.items.map((i) => i.price)).toEqual([18500, 42000]);
    expect(r.changed).toBe(true);
    expect(r.removed).toEqual([]);
    expect(cartTotal(r.items)).toBe(2 * 18500 + 42000);
  });

  it("una variante que no existe o ya no se vende sale del carrito", () => {
    const items: CartItem[] = [
      { ...mate, quantity: 1 },
      { ...termo, variantId: "fantasma", name: "Producto fantasma", quantity: 2 },
    ];
    const r = reconcileCart(items, checks(mateHoy, { variantId: "fantasma", available: false }));
    expect(r.items).toEqual([{ ...mate, quantity: 1, max: 5 }]);
    expect(r.removed).toEqual(["Producto fantasma"]);
    const msg = buildOrderMessage(r.items, { storeName: "El Mate" });
    expect(msg).not.toContain("fantasma");
    expect(msg).toMatch(/Total estimado: \$\s?18\.500/);
  });

  it("un precio no positivo del servidor tampoco se acepta: la línea sale", () => {
    const r = reconcileCart([{ ...mate, quantity: 1 }], checks({ ...mateHoy, price: 0 }));
    expect(r.items).toEqual([]);
    expect(r.removed).toEqual(["Mate Imperial"]);
  });

  it("la cantidad se corta en el tope de stock del catálogo, sumando todas las líneas de la variante", () => {
    const items: CartItem[] = [
      { ...mate, quantity: 99, max: 999999 },
      { ...mate, note: "Para Juan", quantity: 2 },
    ];
    const r = reconcileCart(items, checks(mateHoy));
    expect(r.items).toEqual([{ ...mate, quantity: 5, max: 5 }]);
    expect(r.changed).toBe(true);
    expect(r.removed).toEqual(["Mate Imperial"]);
  });

  it("toma nombre, foto y tope de hoy; sin control de stock queda sin tope propio", () => {
    const r = reconcileCart([{ ...termo, name: "Termo viejo", max: 3, quantity: 1 }], checks({ ...termoHoy, image: "/t.jpg" }));
    expect(r.items).toEqual([{ ...termo, image: "/t.jpg", quantity: 1 }]);
    expect(r.changed).toBe(false);
  });

  it("si nada cambió devuelve el mismo carrito, y lo que no se revisó queda como estaba", () => {
    const items: CartItem[] = [{ ...mate, quantity: 2, max: 5 }, { ...termo, quantity: 1 }];
    const r = reconcileCart(items, checks(mateHoy));
    expect(r.items).toBe(items);
    expect(r).toMatchObject({ changed: false, removed: [] });
  });

  it("lee la respuesta del servidor: lo que falta o viene mal cuenta como no disponible", () => {
    const read = readVariantChecks({ variants: [mateHoy, { ...termoHoy, price: -1 }] }, ["v1", "v2", "v3"]);
    expect(read).toEqual({
      v1: mateHoy,
      v2: { variantId: "v2", available: false },
      v3: { variantId: "v3", available: false },
    });
    expect(readVariantChecks("basura", ["v1"])).toBeNull();
  });

  it("volver a agregar una variante actualiza el precio y el tope de la línea", () => {
    let items = addItem([], { ...mate, price: 15000, max: 3 }, 2);
    items = addItem(items, { ...mate, price: 18500, max: 4 }, 1);
    expect(items).toEqual([{ ...mate, price: 18500, max: 4, quantity: 3 }]);
    // Desde la tarjeta no viene tope: se conserva el que ya tenía
    items = addItem(items, { ...mate, price: 18000 }, 5);
    expect(items).toEqual([{ ...mate, price: 18000, max: 4, quantity: 4 }]);
  });

  it("no agrega una variante con precio no positivo", () => {
    expect(addItem([], { ...mate, price: 0 })).toEqual([]);
    expect(addItem([], { ...mate, price: -5000 })).toEqual([]);
  });

  it("el guardado descarta precios no positivos o inválidos y cantidades inválidas", () => {
    const raw = [
      { ...mate, quantity: 1 },
      { ...mate, variantId: "a", price: 0, quantity: 1 },
      { ...mate, variantId: "b", price: -5000, quantity: 1 },
      { ...mate, variantId: "c", price: Number.NaN, quantity: 1 },
      { ...mate, variantId: "d", quantity: -3 },
      { ...mate, variantId: "e", quantity: Number.POSITIVE_INFINITY },
      { ...mate, variantId: "f", quantity: "2" },
    ];
    expect(sanitizeCart(raw)).toEqual([{ ...mate, quantity: 1 }]);
    expect(sanitizeCart([{ ...mate, quantity: 99999, max: 999999 }])).toEqual([{ ...mate, quantity: MAX_QUANTITY, max: MAX_QUANTITY }]);
  });

  it("el guardado no pasa del máximo de líneas", () => {
    const many = Array.from({ length: MAX_LINES + 5 }, (_, n) => ({ ...mate, variantId: `v${n}`, quantity: 1 }));
    expect(sanitizeCart(many)).toHaveLength(MAX_LINES);
    const full = sanitizeCart(many);
    expect(addItem(full, { ...termo, variantId: "nueva" })).toBe(full);
  });
});
