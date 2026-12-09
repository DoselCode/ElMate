import type { MetadataRoute } from "next";
import { getCategories, listAllProducts } from "@/back/landing/catalog";
import { BLOG_POSTS } from "@/front/landing/content";
import { buildSitemap, SITE_URL } from "@/shared/seo";

// Productos y categorías nuevos aparecen en el sitemap dentro de la hora
export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [categories, products] = await Promise.all([getCategories(), listAllProducts()]);
  return buildSitemap(SITE_URL, {
    categories: categories.map((c) => c.slug),
    products,
    posts: BLOG_POSTS.map((p) => p.slug),
    now: new Date(),
  });
}
