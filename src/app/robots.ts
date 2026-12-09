import type { MetadataRoute } from "next";
import { SITE_URL } from "@/shared/seo";

// El panel y la API no se rastrean; el resto de la web, sí
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/admin", "/api/"] },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
