import type { MetadataRoute } from "next";
import type { SearchParams } from "./query";
import { parseShopFilters } from "./shop-filters";
import type { PublicProduct, PublicVariant, StoreInfo } from "./types";
import { normalizeWhatsappNumber } from "./whatsapp";

/**
 * SEO de la web pública: dominio canónico, datos estructurados (JSON-LD) para Google y el sitemap.
 * Todo es puro (sin Next ni base) para poder probarlo.
 */

/** Ciudad del local: va en el JSON-LD y en los textos para búsquedas locales. */
export const STORE_CITY = "Córdoba";

export const SITE_DESCRIPTION = "Tienda de mates, termos, bombillas, yerbas y combos en Córdoba. Armá tu pedido online y confirmalo por WhatsApp.";

/** Base de Open Graph: una página que define su propio openGraph reemplaza el del layout entero, así que la repite. */
export const OPEN_GRAPH_BASE = { siteName: "El Mate", locale: "es_AR", type: "website" } as const;

/** app/opengraph-image.jpg: la usan las páginas con openGraph propio que no tienen foto. */
export const DEFAULT_SHARE_IMAGE = { url: "/opengraph-image.jpg", width: 1200, height: 630, alt: "El Mate, almacén de yerba mate en Córdoba" };

type SiteEnv = { NEXT_PUBLIC_SITE_URL?: string; VERCEL_PROJECT_PRODUCTION_URL?: string };

/**
 * Dominio público, sin barra final. NEXT_PUBLIC_SITE_URL gana (dominio propio);
 * si no, el dominio de producción que Vercel expone solo; en local, localhost.
 */
export function resolveSiteUrl(env: SiteEnv): string {
  const explicit = env.NEXT_PUBLIC_SITE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  const vercel = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercel) return `https://${vercel.replace(/\/+$/, "")}`;
  return "http://localhost:3000";
}

export const SITE_URL = resolveSiteUrl({
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  VERCEL_PROJECT_PRODUCTION_URL: process.env.VERCEL_PROJECT_PRODUCTION_URL,
});

/** JSON para un <script type="application/ld+json">: escapa "<" para que ningún texto pueda cerrar la etiqueta. */
export function serializeJsonLd(data: object): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

type JsonLd = Record<string, unknown>;

/** El local como tienda física de Córdoba (aparece en la home). */
export function storeJsonLd(store: StoreInfo, site: string): JsonLd {
  const whatsapp = normalizeWhatsappNumber(store.whatsapp_number);
  const telephone = store.phone ?? (whatsapp ? `+${whatsapp}` : null);
  return {
    "@context": "https://schema.org",
    "@type": "Store",
    name: store.name,
    url: `${site}/`,
    image: `${site}/opengraph-image.jpg`,
    ...(store.logo ? { logo: store.logo } : {}),
    ...(store.tagline ? { description: store.tagline } : {}),
    ...(telephone ? { telephone } : {}),
    address: {
      "@type": "PostalAddress",
      ...(store.address ? { streetAddress: store.address } : {}),
      addressLocality: STORE_CITY,
      addressRegion: STORE_CITY,
      addressCountry: "AR",
    },
    ...(store.instagram_url ? { sameAs: [store.instagram_url] } : {}),
  };
}

const availability = (inStock: boolean) => (inStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock");

/** Descripción del producto para buscadores; si no se cargó, una genérica con la ciudad. */
export const productDescription = (product: Pick<PublicProduct, "name" | "description">) =>
  product.description.trim() || `${product.name} en El Mate, ${STORE_CITY}.`;

/**
 * Producto con su precio en pesos y si hay stock: lo que Google muestra en los resultados.
 * Con varias variantes va un Offer por variante: Google pide no usar AggregateOffer para variantes.
 */
export function productJsonLd(product: PublicProduct, variants: PublicVariant[], site: string): JsonLd {
  const url = `${site}/producto/${product.slug}`;
  const offer = (price: number, inStock: boolean, name = "") => ({
    "@type": "Offer",
    ...(name ? { name } : {}),
    price,
    priceCurrency: "ARS",
    availability: availability(inStock),
    itemCondition: "https://schema.org/NewCondition",
    url,
  });
  const offers =
    variants.length > 1
      ? variants.map((v) => offer(v.price, v.in_stock, v.label))
      : variants.length === 1
        ? offer(variants[0].price, variants[0].in_stock)
        : offer(product.price, product.in_stock);
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    description: productDescription(product),
    ...(product.images.length > 0 ? { image: product.images } : {}),
    url,
    ...(product.brand ? { brand: { "@type": "Brand", name: product.brand } } : {}),
    ...(product.category_name ? { category: product.category_name } : {}),
    offers,
  };
}

/**
 * Categoría de /tienda que cuenta para Google (null = la tienda general). Cada categoría existente es una
 * página propia; el orden, la página, la búsqueda y los demás filtros son variantes de la misma URL canónica.
 */
export function shopCategory<C extends { slug: string }>(sp: SearchParams, categories: C[]): C | null {
  const { category } = parseShopFilters(sp);
  return (category && categories.find((c) => c.slug === category)) || null;
}

export const shopCanonical = (category: { slug: string } | null) => (category ? `/tienda?categoria=${category.slug}` : "/tienda");

type SitemapInput = {
  categories: string[];
  products: Pick<PublicProduct, "slug" | "created_at">[];
  posts: string[];
  now: Date;
};

export function buildSitemap(site: string, { categories, products, posts, now }: SitemapInput): MetadataRoute.Sitemap {
  return [
    { url: `${site}/`, lastModified: now, changeFrequency: "daily", priority: 1 },
    { url: `${site}/tienda`, lastModified: now, changeFrequency: "daily", priority: 0.9 },
    ...categories.map((slug) => ({ url: `${site}/tienda?categoria=${slug}`, lastModified: now, changeFrequency: "weekly" as const, priority: 0.8 })),
    ...products.map((p) => ({ url: `${site}/producto/${p.slug}`, lastModified: new Date(p.created_at), changeFrequency: "weekly" as const, priority: 0.7 })),
    ...posts.map((slug) => ({ url: `${site}/blog/${slug}`, changeFrequency: "monthly" as const, priority: 0.5 })),
  ];
}
