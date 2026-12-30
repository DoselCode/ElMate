import "server-only";
import { cache } from "react";
import { safeSearch } from "@/shared/query";
import { ALL_PROMOS, offerableFacets, parseShopFilters } from "@/shared/shop-filters";
import type { SearchParams } from "@/shared/query";
import { EMPTY_FACETS, type HomeData, type ProductPageData, type PublicCategory, type PublicProduct, type PublicPromotion, type SearchResult, type ShopFacets, type ShopFilters, type StoreInfo } from "@/shared/types";
import { demoSource } from "./demo-source";
import type { CatalogSource, FacetQuery } from "./source";
import { supabaseSource } from "./supabase-source";

/**
 * Lecturas de la web pública. Es lo único que importan las páginas de la landing.
 * Con ELMATE_DEMO=1 usa datos de ejemplo en memoria; si no, Supabase.
 *
 * Si la base falla, estas lecturas fallan (no devuelven vacío): así Next sigue mostrando la última versión buena
 * de las páginas en caché. Con una lista vacía guardaría la home sin productos, o un 404 de un producto que existe.
 * La excepción son los filtros laterales de la tienda, que no se cachea: sin ellos se puede seguir comprando.
 */

export const isDemoCatalog = process.env.ELMATE_DEMO === "1";
const source: CatalogSource = isDemoCatalog ? demoSource : supabaseSource;

export const SHOP_PAGE_SIZE = 12;

async function safe<T>(what: string, fallback: T, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    console.error(`Catálogo: no se pudo cargar ${what}`, error);
    return fallback;
  }
}

// cache(): el layout y la página piden lo mismo en una visita; se consulta una sola vez
export const getStoreInfo = cache((): Promise<StoreInfo> => source.storeInfo());
/** Categorías con al menos un producto en la web: una vacía no se muestra (menú, home) porque llevaría a una lista vacía. */
export const getCategories = cache(
  async (): Promise<PublicCategory[]> => (await source.categories()).filter((c) => c.product_count > 0),
);
/** Promociones vigentes ahora. */
export const getPromotions = cache((): Promise<PublicPromotion[]> => source.promotions());

export async function getHomeData(): Promise<HomeData> {
  const [featured, offers, bestIds] = await Promise.all([
    // Las vidrieras de la home muestran solo productos con foto real
    source.products({ featuredOnly: true, withImages: true, sort: "destacados", limit: 8 }),
    source.products({ onlyOffers: true, withImages: true, sort: "mayor-descuento", limit: 4 }),
    source.bestSellerIds(),
  ]);

  // Más vendidos según las ventas; si todavía hay pocas, se completa con destacados
  const ids = bestIds.slice(0, 4);
  const best = ids.length ? (await source.products({ ids, withImages: true, sort: "destacados", limit: 4 })).rows : [];
  best.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  if (best.length < 4) {
    const fill = await source.products({ withImages: true, sort: "destacados", limit: 8 });
    for (const p of fill.rows) {
      if (best.length >= 4) break;
      if (!best.some((b) => b.id === p.id)) best.push(p);
    }
  }

  return { featured: featured.rows, offers: offers.rows, bestSellers: best };
}

/**
 * Productos de una promoción para ilustrar su card en la home: los de mayor descuento que tengan foto (hasta 4).
 * Sin ninguno, la home usa los productos en oferta.
 */
export async function getPromotionShowcase(slug: string): Promise<PublicProduct[]> {
  const ids = await source.promotionProductIds(slug);
  if (ids.length === 0) return [];
  const { rows } = await source.products({ ids: ids.slice(0, 100), sort: "mayor-descuento", limit: 12 });
  return rows.filter((p) => p.images.length > 0).slice(0, 4);
}

/** Claves de las opciones de variante que existen en el catálogo (una consulta por visita). */
const getShopOptionKeys = cache(async (): Promise<string[]> => {
  const facets = await safe("opciones de variante", EMPTY_FACETS, () => source.facets({}));
  return offerableFacets(facets).options.map((o) => o.key);
});

/** Filtros de la URL; los parámetros que no son una opción del catálogo (?ref=..., ?utm_...) se ignoran. */
export async function resolveShopFilters(sp: SearchParams): Promise<ShopFilters> {
  return parseShopFilters(sp, await getShopOptionKeys());
}

/** Productos de una promoción, o de todas las vigentes con ALL_PROMOS. */
const getPromoProductIds = cache(async (promo: string): Promise<string[]> => {
  const slugs = promo === ALL_PROMOS ? (await getPromotions()).map((p) => p.slug) : [promo];
  const ids = await Promise.all(slugs.map((slug) => source.promotionProductIds(slug)));
  return [...new Set(ids.flat())];
});

/** Filtros de la tienda en el formato de las consultas; null si la promo pedida no tiene productos. */
async function shopQueryFilters(f: ShopFilters): Promise<FacetQuery | null> {
  let ids: string[] | undefined;
  if (f.promo) {
    ids = await getPromoProductIds(f.promo);
    if (ids.length === 0) return null;
  }
  return {
    ids,
    q: f.q || undefined,
    category: f.category || undefined,
    onlyOffers: f.offers,
    brands: f.brands,
    priceMin: f.price.min ?? undefined,
    priceMax: f.price.max ?? undefined,
    options: f.options,
    inStock: f.inStock,
  };
}

export async function listShopProducts(f: ShopFilters): Promise<{ rows: PublicProduct[]; total: number }> {
  const query = await shopQueryFilters(f);
  if (!query) return { rows: [], total: 0 };
  return source.products({ ...query, sort: f.sort, limit: SHOP_PAGE_SIZE, offset: (f.page - 1) * SHOP_PAGE_SIZE });
}

/** Opciones de los filtros laterales con su cantidad. Si fallan, la tienda se ve sin barra lateral. */
export async function getShopFacets(f: ShopFilters): Promise<ShopFacets> {
  const query = await shopQueryFilters(f);
  if (!query) return EMPTY_FACETS;
  return offerableFacets(await safe("filtros", EMPTY_FACETS, () => source.facets(query)));
}

export const SEARCH_LIMIT = 6;

/** Búsqueda mientras se escribe (buscador del header): los primeros resultados y el total. */
export async function searchProducts(text: string): Promise<{ rows: SearchResult[]; total: number }> {
  const q = safeSearch(text);
  if (q.length < 2) return { rows: [], total: 0 };
  const { rows, total } = await source.products({ q, sort: "destacados", limit: SEARCH_LIMIT });
  return {
    total,
    rows: rows.map((p) => ({
      id: p.id,
      name: p.name,
      slug: p.slug,
      image: p.images[0] ?? null,
      price: p.price,
      compare_at_price: p.compare_at_price,
      has_price_range: p.has_price_range,
      unit: p.unit,
      category_name: p.category_name,
    })),
  };
}

/** Todos los productos de la web (para el sitemap), de a tandas para no chocar con el límite de filas de Supabase. */
export async function listAllProducts(): Promise<PublicProduct[]> {
  const batch = 500;
  const all: PublicProduct[] = [];
  for (let offset = 0; ; offset += batch) {
    const { rows, total } = await source.products({ sort: "destacados", limit: batch, offset });
    all.push(...rows);
    if (rows.length < batch || all.length >= total) return all;
  }
}

// cache(): la metadata y la página piden el mismo producto en una visita
export const getProductPage = cache(async (slug: string): Promise<ProductPageData | null> => {
  const product = await source.productBySlug(slug);
  if (!product) return null;

  const [variants, related, paymentMethods] = await Promise.all([
    source.variants(product.id),
    source.products({ category: product.category_slug ?? undefined, excludeId: product.id, sort: "destacados", limit: 4 }),
    source.paymentMethods(),
  ]);
  return { product, variants, related: related.rows, paymentMethods };
});
