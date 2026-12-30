import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const ID = "7f1f4a52-3c58-4c0e-9a51-0d2f6f3a9b11";
type Result = { data: unknown; error: unknown };
const down: Result = { data: null, error: { message: "corte" } };
const tables: Record<string, Result> = {};
const rpc = vi.fn(async () => ({ data: ID, error: null }));

/** Consulta encadenada que siempre termina en el resultado cargado para esa tabla. */
function query(result: Result) {
  const q: Record<string, unknown> = { then: (ok: (r: Result) => unknown) => Promise.resolve(result).then(ok) };
  for (const m of ["select", "eq", "in", "is", "order", "maybeSingle"]) q[m] = () => q;
  return q;
}
const supabase = { from: (name: string) => query(tables[name] ?? { data: null, error: null }), rpc };

vi.mock("@/back/shared/supabase/server", () => ({ createClient: async () => supabase }));
vi.mock("@/back/admin/auth/session", () => ({ requireAdmin: async () => {}, getAdminOrNull: async () => ({ id: ID }) }));

const { getPromotionForEdit } = await import("./promotions/queries");
const { savePromotionAction } = await import("./promotions/actions");
const { saveProductAction } = await import("./stock/actions");

const promotion = {
  id: ID, name: "Promo", description: "", active: true, startsAt: "2026-12-01T00:00", endsAt: "",
  showCard: false, cardTitle: "", cardText: "", cardCta: "", cardImage: "",
  items: [{ variantId: ID, promoPrice: 100 }],
};
const product = {
  id: ID, name: "Mate", description: "", categoryId: null, supplierId: null, brand: "", unit: "unidad", trackStock: true,
  optionNames: [], images: [], isVisible: true, badge: "", isFeatured: false, showInNews: false, webOrder: null, customizationLabel: "",
  variants: [{ sku: "", barcode: "", attributes: {}, price: 100, compareAtPrice: null, cost: 0, marginPct: null, minStock: 0, initialStock: 0, active: true, image: "" }],
};

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  rpc.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("un corte al leer no se confunde con algo que no existe", () => {
  it("editar promoción: falla la promoción", async () => {
    tables.promotions = down;
    await expect(getPromotionForEdit(ID)).rejects.toThrow();
  });

  it("editar promoción: fallan los datos de los productos", async () => {
    tables.promotions = { data: { id: ID }, error: null };
    tables.promotion_items = { data: [{ variant_id: ID, promo_price: 1 }], error: null };
    tables.stock_overview = down;
    await expect(getPromotionForEdit(ID)).rejects.toThrow();
  });

  it.each(["stock_overview", "promotions"])("guardar promoción: falla %s", async (table) => {
    tables.stock_overview = { data: [{ variant_id: ID, product_name: "Mate", price: 200 }], error: null };
    tables.promotions = { data: { slug: "promo" }, error: null };
    tables[table] = down;
    const res = await savePromotionAction(promotion);
    expect(res).toEqual({ ok: false, error: "No se pudo completar la operación. Probá de nuevo." });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("guardar producto: falla la lectura del producto", async () => {
    tables.products = down;
    const res = await saveProductAction(product);
    expect(res).toEqual({ ok: false, error: "No se pudo completar la operación. Probá de nuevo." });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("sin cortes, todo sigue igual", () => {
  it("guarda la promoción y el producto", async () => {
    tables.stock_overview = { data: [{ variant_id: ID, product_name: "Mate", price: 200 }], error: null };
    tables.promotions = { data: { slug: "promo" }, error: null };
    tables.products = { data: { slug: "mate" }, error: null };
    expect(await savePromotionAction(promotion)).toEqual({ ok: true, id: ID });
    expect(await saveProductAction(product)).toEqual({ ok: true, id: ID });
  });

  it("avisa si la promoción o el producto se borraron de verdad", async () => {
    tables.stock_overview = { data: [{ variant_id: ID, product_name: "Mate", price: 200 }], error: null };
    expect(await savePromotionAction(promotion)).toEqual({ ok: false, error: "La promoción ya no existe." });
    expect(await saveProductAction(product)).toEqual({ ok: false, error: "El producto ya no existe." });
  });
});
