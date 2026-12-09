import type { Metadata } from "next";
import { Barlow, Barlow_Condensed } from "next/font/google";
import "@/front/shared/styles/globals.css";
import { OPEN_GRAPH_BASE, SITE_DESCRIPTION, SITE_URL } from "@/shared/seo";

// Barlow (texto) y Barlow Condensed (títulos): condensada y pesada, cercana a las letras apiladas del logo
const barlow = Barlow({ variable: "--font-barlow", subsets: ["latin"], weight: ["400", "500", "600", "700", "800"] });
const barlowCondensed = Barlow_Condensed({ variable: "--font-barlow-condensed", subsets: ["latin"], weight: ["600", "700", "800"] });

// La imagen para compartir es app/opengraph-image.jpg (1200x630); cada producto la reemplaza por su foto.
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "El Mate · Mates, termos y yerbas en Córdoba", template: "%s · El Mate" },
  description: SITE_DESCRIPTION,
  applicationName: "El Mate",
  openGraph: { ...OPEN_GRAPH_BASE },
  twitter: { card: "summary_large_image" },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es-AR" data-scroll-behavior="smooth" className={`${barlow.variable} ${barlowCondensed.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
