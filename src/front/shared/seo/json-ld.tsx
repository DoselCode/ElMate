import { serializeJsonLd } from "@/shared/seo";

/** Datos estructurados para buscadores (schema.org). No se ve en la página. */
export function JsonLd({ data }: { data: object }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }} />;
}
