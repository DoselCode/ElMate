import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getProductPage } from "@/back/landing/catalog";
import { ProductScreen } from "@/front/landing/product/product-screen";
import { JsonLd } from "@/front/shared/seo/json-ld";
import { DEFAULT_SHARE_IMAGE, OPEN_GRAPH_BASE, productDescription, productJsonLd, SITE_URL } from "@/shared/seo";

export const revalidate = 60;

// Lista vacía = cada producto se genera la primera vez que alguien lo visita y queda en caché (ISR),
// en lugar de consultarse a Supabase en cada visita.
export async function generateStaticParams() {
  return [];
}

export async function generateMetadata({ params }: PageProps<"/producto/[slug]">): Promise<Metadata> {
  const data = await getProductPage((await params).slug);
  if (!data) return { title: "Producto no encontrado", robots: { index: false } };
  const { product } = data;
  const url = `/producto/${product.slug}`;
  const description = productDescription(product);
  // Al compartir el link se ve la foto del producto; sin foto, la imagen general de la web
  const images = [product.images[0] ? { url: product.images[0], alt: product.name } : DEFAULT_SHARE_IMAGE];
  return {
    title: product.name,
    description,
    alternates: { canonical: url },
    openGraph: { ...OPEN_GRAPH_BASE, title: product.name, description, url, images },
    twitter: { card: "summary_large_image", title: product.name, description, images },
  };
}

export default async function ProductPage({ params }: PageProps<"/producto/[slug]">) {
  const data = await getProductPage((await params).slug);
  if (!data) notFound();
  return (
    <>
      <JsonLd data={productJsonLd(data.product, data.variants, SITE_URL)} />
      <ProductScreen data={data} />
    </>
  );
}
