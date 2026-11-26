import "server-only";
import { z } from "zod";
import { MAX_LINES, MAX_QUANTITY, type VariantCheck } from "@/shared/cart";
import { isDemoCatalog } from "./catalog";
import { demoSource } from "./demo-source";
import type { CatalogSource } from "./source";
import { supabaseSource } from "./supabase-source";

/**
 * Revisión del carrito de la web contra el catálogo. El carrito vive en el navegador y puede estar
 * viejo (promo vencida, sin stock, producto oculto) o adulterado: precio, tope y disponibilidad salen
 * siempre de las vistas public_* (las mismas que muestra la tienda), nunca de lo guardado.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Ids del catálogo de ejemplo (ELMATE_DEMO=1): "p-3", "v-3-1". */
const DEMO_ID = /^[pv]-\d{1,3}(-\d{1,3})?$/;

const lineSchema = z.object({ variantId: z.string().max(64), productId: z.string().max(64) });
const requestSchema = z.object({ items: z.array(lineSchema).min(1).max(MAX_LINES) });

export type CartCheckLine = z.infer<typeof lineSchema>;

/** Cuerpo de POST /api/carrito: `{ items: [{ variantId, productId }] }`, hasta MAX_LINES. null si no es válido. */
export function parseCartCheckRequest(body: unknown): CartCheckLine[] | null {
  const parsed = requestSchema.safeParse(body);
  return parsed.success ? parsed.data.items : null;
}

type Deps = { source: CatalogSource; demo: boolean };
// La misma fuente que usa el resto de la web (catalog.ts)
const defaults: Deps = { source: isDemoCatalog ? demoSource : supabaseSource, demo: isDemoCatalog };

/**
 * Estado de hoy de cada variante pedida: una entrada por variante, en el orden en que llegaron.
 * Un id con formato inválido o una variante que no es de ese producto cuenta como no disponible.
 * Si la base falla, lanza: un error nunca se informa como "no disponible" (el carrito vaciaría líneas).
 */
export async function checkCart(lines: CartCheckLine[], deps: Deps = defaults): Promise<VariantCheck[]> {
  const isId = (id: string) => UUID.test(id) || (deps.demo && DEMO_ID.test(id));
  // Una vez cada variante (si se repite, manda la primera línea)
  const wanted = new Map<string, string>();
  for (const l of lines) if (!wanted.has(l.variantId)) wanted.set(l.variantId, l.productId);
  const valid = [...wanted].filter(([variantId, productId]) => isId(variantId) && isId(productId));
  const productIds = [...new Set(valid.map(([, productId]) => productId))];

  const [products, variants] = productIds.length
    ? await Promise.all([
        deps.source.products({ ids: productIds, sort: "destacados", limit: productIds.length }),
        Promise.all(productIds.map((id) => deps.source.variants(id))),
      ])
    : [{ rows: [] }, []];
  const productById = new Map(products.rows.map((p) => [p.id, p]));
  const variantById = new Map(variants.flat().map((v) => [v.id, v]));

  return [...wanted].map(([variantId, productId]): VariantCheck => {
    const product = productById.get(productId);
    const variant = variantById.get(variantId);
    const max = variant?.max_quantity == null ? null : Math.min(Math.floor(Number(variant.max_quantity)), MAX_QUANTITY);
    const sellable =
      isId(variantId) &&
      isId(productId) &&
      product !== undefined &&
      variant !== undefined &&
      variant.product_id === productId &&
      variant.in_stock &&
      Number.isFinite(variant.price) &&
      variant.price > 0 &&
      (max === null || max >= 1);
    if (!sellable) return { variantId, available: false };
    return {
      variantId,
      available: true,
      productId,
      slug: product.slug,
      name: product.name,
      variantLabel: variant.label,
      price: variant.price,
      // Igual que al agregar desde la página del producto: la foto de la variante o la del producto
      image: variant.image ?? product.images[0] ?? null,
      max,
    };
  });
}
