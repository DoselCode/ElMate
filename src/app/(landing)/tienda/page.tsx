import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { countShopProducts, getCategories, getPromotions, getShopFacets, listShopProducts, resolveShopFilters, SHOP_PAGE_SIZE } from "@/back/landing/catalog";
import { ShopScreen } from "@/front/landing/shop/shop-screen";
import { pageOverflowTarget, shopQuery } from "@/shared/shop-filters";

export const metadata: Metadata = {
  title: "Tienda",
  description: "Mates, termos, bombillas, yerbas y combos. Armá tu pedido y confirmalo por WhatsApp.",
};

export default async function ShopPage({ searchParams }: PageProps<"/tienda">) {
  const filters = await resolveShopFilters(await searchParams);
  const [list, facets, categories, promotions] = await Promise.all([listShopProducts(filters), getShopFacets(filters), getCategories(), getPromotions()]);
  // Página pasada del final (link viejo o escrito a mano): a la última con productos, en vez de "no hay productos"
  if (list.rows.length === 0 && filters.page > 1) {
    const target = pageOverflowTarget(filters.page, await countShopProducts(filters), SHOP_PAGE_SIZE);
    if (target !== null) redirect(`/tienda${shopQuery(filters, { page: target })}`);
  }
  const promotion = filters.promo ? (promotions.find((p) => p.slug === filters.promo) ?? null) : null;
  return <ShopScreen list={list} filters={filters} facets={facets} categories={categories} promotion={promotion} pageSize={SHOP_PAGE_SIZE} />;
}
