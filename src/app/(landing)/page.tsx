import { getCategories, getHomeData, getPromotions, getPromotionShowcase, getStoreInfo } from "@/back/landing/catalog";
import type { Metadata } from "next";
import { getInstagramFeed } from "@/back/landing/instagram-feed";
import { HomeScreen } from "@/front/landing/home/home-screen";
import { JsonLd } from "@/front/shared/seo/json-ld";
import { SITE_URL, storeJsonLd } from "@/shared/seo";

export const revalidate = 60;

export const metadata: Metadata = { alternates: { canonical: "/" } };

export default async function HomePage() {
  const [data, categories, promotions, store, instagramFeed] = await Promise.all([
    getHomeData(),
    getCategories(),
    getPromotions(),
    getStoreInfo(),
    getInstagramFeed(),
  ]);
  // Fotos de los productos de cada card de promo (la home muestra hasta 2 cards)
  const cards = promotions.filter((p) => p.show_card).slice(0, 2);
  const showcase = Object.fromEntries(await Promise.all(cards.map(async (p) => [p.slug, await getPromotionShowcase(p.slug)] as const)));
  return (
    <>
      <JsonLd data={storeJsonLd(store, SITE_URL)} />
      <HomeScreen data={data} categories={categories} promotions={promotions} store={store} promoShowcase={showcase} instagramFeed={instagramFeed} />
    </>
  );
}
