import { describe, expect, it, vi } from "vitest";
import type { PublicProduct, PublicVariant } from "@/shared/types";
import type { CatalogSource } from "./source";

vi.mock("server-only", () => ({}));

const { checkCart, parseCartCheckRequest } = await import("./cart-check");

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const V1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const V2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const V3 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const GHOST = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const product = (id: string, name: string, slug: string, images: string[] = []) => ({ id, name, slug, images }) as PublicProduct;
const variant = (v: Partial<PublicVariant> & Pick<PublicVariant, "id" | "product_id">): PublicVariant => ({
  attributes: {},
  label: "",
  price: 1000,
  compare_at_price: null,
  image: null,
  in_stock: true,
  max_quantity: null,
  ...v,
});

/** Catálogo falso: solo lo que usa la revisión del carrito. */
function fakeSource() {
  const products = [product(P1, "Mate Imperial", "mate-imperial", ["/mate.jpg"]), product(P2, "Termo 1L", "termo-1l")];
  const variants = [
    // Con promo vigente: la vista ya devuelve el precio de promo
    variant({ id: V1, product_id: P1, label: "Negro", price: 15000, compare_at_price: 18500, max_quantity: 3 }),
    variant({ id: V2, product_id: P1, label: "Rojo", in_stock: false, max_quantity: 0 }),
    variant({ id: V3, product_id: P2, price: 42000, image: "/termo.jpg" }),
  ];
  const source = {
    products: vi.fn(async (q: { ids?: string[] }) => {
      const rows = products.filter((p) => q.ids?.includes(p.id));
      return { rows, total: rows.length };
    }),
    variants: vi.fn(async (productId: string) => variants.filter((v) => v.product_id === productId)),
  };
  return { source, deps: { source: source as unknown as CatalogSource, demo: false } };
}

describe("revisión del carrito: pedido", () => {
  it("acepta una lista de variantes con su producto", () => {
    expect(parseCartCheckRequest({ items: [{ variantId: V1, productId: P1 }] })).toEqual([{ variantId: V1, productId: P1 }]);
  });

  it("rechaza pedidos vacíos, mal formados o con demasiadas variantes", () => {
    expect(parseCartCheckRequest(null)).toBeNull();
    expect(parseCartCheckRequest({ items: [] })).toBeNull();
    expect(parseCartCheckRequest({ items: [{ variantId: 5, productId: P1 }] })).toBeNull();
    expect(parseCartCheckRequest({ items: [{ variantId: "x".repeat(65), productId: P1 }] })).toBeNull();
    const many = Array.from({ length: 51 }, () => ({ variantId: V1, productId: P1 }));
    expect(parseCartCheckRequest({ items: many })).toBeNull();
    expect(parseCartCheckRequest({ items: many.slice(0, 50) })).toHaveLength(50);
  });
});

describe("revisión del carrito: catálogo", () => {
  it("devuelve precio de hoy (con promo), tope, nombre y foto de cada variante", async () => {
    const { deps } = fakeSource();
    const result = await checkCart(
      [
        { variantId: V1, productId: P1 },
        { variantId: V3, productId: P2 },
      ],
      deps,
    );
    expect(result).toEqual([
      { variantId: V1, available: true, productId: P1, slug: "mate-imperial", name: "Mate Imperial", variantLabel: "Negro", price: 15000, image: "/mate.jpg", max: 3 },
      { variantId: V3, available: true, productId: P2, slug: "termo-1l", name: "Termo 1L", variantLabel: "", price: 42000, image: "/termo.jpg", max: null },
    ]);
  });

  it("sin stock, inexistente o de otro producto cuenta como no disponible", async () => {
    const { deps } = fakeSource();
    const result = await checkCart(
      [
        { variantId: V2, productId: P1 },
        { variantId: GHOST, productId: P1 },
        { variantId: V3, productId: P1 },
      ],
      deps,
    );
    expect(result).toEqual([
      { variantId: V2, available: false },
      { variantId: GHOST, available: false },
      { variantId: V3, available: false },
    ]);
  });

  it("ids que no son UUID no se consultan: cuentan como no disponibles", async () => {
    const { source, deps } = fakeSource();
    const result = await checkCart(
      [
        { variantId: "fantasma", productId: P1 },
        { variantId: V1, productId: "'; drop table products; --" },
      ],
      deps,
    );
    expect(result).toEqual([
      { variantId: "fantasma", available: false },
      { variantId: V1, available: false },
    ]);
    expect(source.variants).not.toHaveBeenCalled();
    expect(source.products).not.toHaveBeenCalled();
  });

  it("consulta una vez por producto aunque haya varias líneas de la misma variante", async () => {
    const { source, deps } = fakeSource();
    const result = await checkCart(
      [
        { variantId: V1, productId: P1 },
        { variantId: V1, productId: P1 },
        { variantId: V2, productId: P1 },
      ],
      deps,
    );
    expect(result.map((r) => r.variantId)).toEqual([V1, V2]);
    expect(source.variants).toHaveBeenCalledTimes(1);
    expect(source.products).toHaveBeenCalledTimes(1);
  });

  it("si la base falla no informa 'no disponible': lanza", async () => {
    const { source, deps } = fakeSource();
    source.variants.mockRejectedValueOnce(new Error("sin conexión"));
    await expect(checkCart([{ variantId: V1, productId: P1 }], deps)).rejects.toThrow("sin conexión");
  });

  it("en el catálogo de ejemplo acepta sus ids", async () => {
    const { source, deps } = fakeSource();
    await checkCart([{ variantId: "v-0-1", productId: "p-0" }], { ...deps, demo: true });
    expect(source.variants).toHaveBeenCalledWith("p-0");
  });
});
