import type { Metadata } from "next";
import { getCategories, getPromotions, getShopFacets, listShopProducts, resolveShopFilters, SHOP_PAGE_SIZE } from "@/back/landing/catalog";
import { ShopScreen } from "@/front/landing/shop/shop-screen";
import { SITE_DESCRIPTION, shopCanonical, shopCategory } from "@/shared/seo";

export async function generateMetadata({ searchParams }: PageProps<"/tienda">): Promise<Metadata> {
  const sp = await searchParams;
  const category = shopCategory(sp, await getCategories());
  return {
    title: category ? category.name : "Tienda",
    description: category ? `${category.name} en El Mate, Córdoba. Armá tu pedido online y confirmalo por WhatsApp.` : SITE_DESCRIPTION,
    alternates: { canonical: shopCanonical(category) },
    // Las búsquedas no se indexan (contenido repetido), pero se siguen sus links a productos
    ...(sp.q ? { robots: { index: false, follow: true } } : {}),
  };
}

export default async function ShopPage({ searchParams }: PageProps<"/tienda">) {
  const filters = await resolveShopFilters(await searchParams);
  const [list, facets, categories, promotions] = await Promise.all([listShopProducts(filters), getShopFacets(filters), getCategories(), getPromotions()]);
  const promotion = filters.promo ? (promotions.find((p) => p.slug === filters.promo) ?? null) : null;
  return <ShopScreen list={list} filters={filters} facets={facets} categories={categories} promotion={promotion} pageSize={SHOP_PAGE_SIZE} />;
}
