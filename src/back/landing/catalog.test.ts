import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CatalogSource } from "./source";

vi.mock("server-only", () => ({}));

// Una base caída: todas las consultas fallan, salvo las que cada test reemplaza
const down = () => Promise.reject(new Error("base caída"));
const source = vi.hoisted(() => ({}) as Record<keyof CatalogSource, () => Promise<unknown>>);
vi.mock("./supabase-source", () => ({ supabaseSource: source }));

const catalog = await import("./catalog");

beforeEach(() => {
  for (const key of ["storeInfo", "categories", "promotions", "promotionProductIds", "products", "facets", "productBySlug", "variants", "bestSellerIds", "paymentMethods"] as const) {
    source[key] = down;
  }
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("catálogo con la base caída", () => {
  // Si estas lecturas devolvieran vacío, Next guardaría la página vacía o el 404 encima de la última versión buena
  it.each([
    ["la home", () => catalog.getHomeData()],
    ["un producto", () => catalog.getProductPage("mate-imperial")],
    ["el sitemap", () => catalog.listAllProducts()],
    ["los datos del local", () => catalog.getStoreInfo()],
    ["las categorías", () => catalog.getCategories()],
    ["las promociones", () => catalog.getPromotions()],
    ["los productos de una promo", () => catalog.getPromotionShowcase("dia-del-mate")],
  ])("%s falla en lugar de devolver vacío", async (_name, read) => {
    await expect(read()).rejects.toThrow("base caída");
  });

  it("un producto no se guarda sin variantes ni formas de pago si esas consultas fallan", async () => {
    source.productBySlug = async () => ({ id: "1", category_slug: null });
    source.products = async () => ({ rows: [], total: 0 });
    source.paymentMethods = async () => [];
    await expect(catalog.getProductPage("mate-imperial")).rejects.toThrow("base caída");
  });

  it("la tienda sigue sin barra lateral si solo fallan los filtros", async () => {
    const filters = await catalog.resolveShopFilters({});
    expect(await catalog.getShopFacets(filters)).toMatchObject({ categories: [], brands: [], options: [] });
  });
});

describe("catálogo con la base funcionando", () => {
  it("un producto que no existe es null (la página responde 404)", async () => {
    source.productBySlug = async () => null;
    expect(await catalog.getProductPage("no-existe")).toBeNull();
  });
});
