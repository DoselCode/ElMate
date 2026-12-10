import { describe, expect, it } from "vitest";
import { EMPTY_STORE } from "@/back/landing/source";
import type { PublicProduct, PublicVariant } from "./types";
import { buildSitemap, productJsonLd, resolveSiteUrl, serializeJsonLd, shopCanonical, shopCategory, storeJsonLd } from "./seo";

const SITE = "https://elmate.com.ar";

const product = (over: Partial<PublicProduct> = {}): PublicProduct => ({
  id: "p1",
  name: "Mate imperial",
  slug: "mate-imperial",
  description: "Calabaza forrada en cuero",
  images: ["https://x.supabase.co/a.jpg", "https://x.supabase.co/b.jpg"],
  badge: null,
  option_names: [],
  created_at: "2026-01-10T12:00:00Z",
  brand: "Pampa",
  unit: "unidad",
  category_name: "Mates",
  category_slug: "mates",
  variant_id: "v1",
  price: 25000,
  compare_at_price: null,
  discount_pct: null,
  variant_count: 1,
  has_price_range: false,
  in_stock: true,
  is_featured: false,
  show_in_news: true,
  web_order: null,
  customization_label: null,
  brand_key: "pampa",
  option_tags: [],
  option_tags_in_stock: [],
  ...over,
});

const variant = (over: Partial<PublicVariant> = {}): PublicVariant => ({
  id: "v1",
  product_id: "p1",
  attributes: {},
  label: "",
  price: 25000,
  compare_at_price: null,
  image: null,
  in_stock: true,
  max_quantity: null,
  ...over,
});

describe("resolveSiteUrl", () => {
  it("usa NEXT_PUBLIC_SITE_URL sin la barra final", () => {
    expect(resolveSiteUrl({ NEXT_PUBLIC_SITE_URL: "https://elmate.com.ar/", VERCEL_PROJECT_PRODUCTION_URL: "elmate.vercel.app" })).toBe("https://elmate.com.ar");
  });

  it("si no está, usa el dominio de producción de Vercel con https", () => {
    expect(resolveSiteUrl({ VERCEL_PROJECT_PRODUCTION_URL: "elmate.vercel.app" })).toBe("https://elmate.vercel.app");
  });

  it("en local cae a localhost", () => {
    expect(resolveSiteUrl({})).toBe("http://localhost:3000");
  });
});

describe("serializeJsonLd", () => {
  it("escapa < para que un texto no pueda cerrar el <script>", () => {
    const out = serializeJsonLd({ name: "</script><script>alert(1)</script>" });
    expect(out).not.toContain("<");
    expect(JSON.parse(out)).toEqual({ name: "</script><script>alert(1)</script>" });
  });
});

describe("storeJsonLd", () => {
  it("describe el local de Córdoba con contacto, dirección e Instagram", () => {
    const ld = storeJsonLd(
      { ...EMPTY_STORE, phone: "351 555-1234", address: "Av. Colón 1234", instagram_url: "https://www.instagram.com/elmate.cordoba/" },
      SITE,
    );
    expect(ld).toMatchObject({
      "@context": "https://schema.org",
      "@type": "Store",
      name: "El Mate",
      url: "https://elmate.com.ar/",
      image: "https://elmate.com.ar/opengraph-image.jpg",
      telephone: "351 555-1234",
      address: { "@type": "PostalAddress", streetAddress: "Av. Colón 1234", addressLocality: "Córdoba", addressRegion: "Córdoba", addressCountry: "AR" },
      sameAs: ["https://www.instagram.com/elmate.cordoba/"],
    });
  });

  it("sin datos cargados no inventa dirección ni teléfono", () => {
    const ld = storeJsonLd(EMPTY_STORE, SITE);
    expect(ld).not.toHaveProperty("telephone");
    expect(ld).not.toHaveProperty("sameAs");
    expect(ld.address).toEqual({ "@type": "PostalAddress", addressLocality: "Córdoba", addressRegion: "Córdoba", addressCountry: "AR" });
  });

  it("usa el WhatsApp como teléfono si no hay fijo", () => {
    expect(storeJsonLd({ ...EMPTY_STORE, whatsapp_number: "5493515551234" }, SITE).telephone).toBe("+5493515551234");
  });
});

describe("productJsonLd", () => {
  it("un precio: Offer en ARS con stock, url y fotos", () => {
    const ld = productJsonLd(product(), [variant()], SITE);
    expect(ld).toMatchObject({
      "@type": "Product",
      name: "Mate imperial",
      description: "Calabaza forrada en cuero",
      image: ["https://x.supabase.co/a.jpg", "https://x.supabase.co/b.jpg"],
      url: "https://elmate.com.ar/producto/mate-imperial",
      brand: { "@type": "Brand", name: "Pampa" },
      category: "Mates",
      offers: {
        "@type": "Offer",
        price: 25000,
        priceCurrency: "ARS",
        availability: "https://schema.org/InStock",
        itemCondition: "https://schema.org/NewCondition",
        url: "https://elmate.com.ar/producto/mate-imperial",
      },
    });
  });

  it("varias variantes: un Offer por variante con su precio y su stock (Google no acepta AggregateOffer para variantes)", () => {
    const ld = productJsonLd(
      product({ has_price_range: true }),
      [variant({ label: "Grande", price: 30000 }), variant({ id: "v2", label: "Chico", price: 18000, in_stock: false })],
      SITE,
    );
    const common = { "@type": "Offer", priceCurrency: "ARS", itemCondition: "https://schema.org/NewCondition", url: "https://elmate.com.ar/producto/mate-imperial" };
    expect(ld.offers).toEqual([
      { ...common, name: "Grande", price: 30000, availability: "https://schema.org/InStock" },
      { ...common, name: "Chico", price: 18000, availability: "https://schema.org/OutOfStock" },
    ]);
    expect(JSON.stringify(ld)).not.toContain("AggregateOffer");
  });

  it("variante sin etiqueta: el Offer no lleva nombre vacío", () => {
    const ld = productJsonLd(product(), [variant({ label: "" }), variant({ id: "v2", label: "", price: 18000 })], SITE);
    expect((ld.offers as object[]).every((o) => !("name" in o))).toBe(true);
  });

  it("sin stock en ninguna variante: OutOfStock", () => {
    const ld = productJsonLd(product({ in_stock: false }), [variant({ in_stock: false })], SITE);
    expect(ld.offers).toMatchObject({ availability: "https://schema.org/OutOfStock" });
  });

  it("sin marca ni descripción no manda campos vacíos", () => {
    const ld = productJsonLd(product({ brand: null, description: "", category_name: null }), [], SITE);
    expect(ld).not.toHaveProperty("brand");
    expect(ld).not.toHaveProperty("category");
    expect(ld.description).toBe("Mate imperial en El Mate, Córdoba.");
    expect(ld.offers).toMatchObject({ "@type": "Offer", price: 25000 });
  });
});

describe("shopCategory / shopCanonical", () => {
  const categories = [{ slug: "mates", name: "Mates" }, { slug: "termos", name: "Termos" }];
  const canonical = (sp: Record<string, string | string[]>) => shopCanonical(shopCategory(sp, categories));

  it("solo la categoría queda en la URL canónica; orden, página y otros filtros no", () => {
    expect(canonical({ categoria: "mates", orden: "nuevos", page: "2" })).toBe("/tienda?categoria=mates");
    expect(canonical({ orden: "precio-asc", q: "termo" })).toBe("/tienda");
    expect(shopCategory({ categoria: "termos" }, categories)?.name).toBe("Termos");
  });

  it("una categoría que no existe apunta a la tienda general", () => {
    expect(canonical({ categoria: "inventada" })).toBe("/tienda");
  });
});

describe("buildSitemap", () => {
  it("lista home, tienda, categorías, productos y artículos con URLs absolutas", () => {
    const now = new Date("2026-12-09T00:00:00Z");
    const map = buildSitemap(SITE, {
      categories: ["mates"],
      products: [{ slug: "mate-imperial", created_at: "2026-01-10T12:00:00Z" }],
      posts: ["como-curar-tu-mate"],
      now,
    });
    expect(map.map((e) => e.url)).toEqual([
      "https://elmate.com.ar/",
      "https://elmate.com.ar/tienda",
      "https://elmate.com.ar/tienda?categoria=mates",
      "https://elmate.com.ar/producto/mate-imperial",
      "https://elmate.com.ar/blog/como-curar-tu-mate",
    ]);
    expect(map[0]).toMatchObject({ priority: 1, lastModified: now });
    expect(map[3].lastModified).toEqual(new Date("2026-01-10T12:00:00Z"));
  });
});
