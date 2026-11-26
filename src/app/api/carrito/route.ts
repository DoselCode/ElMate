import type { NextRequest } from "next/server";
import { checkCart, parseCartCheckRequest } from "@/back/landing/cart-check";
import { ipFrom, rateLimit } from "@/shared/rate-limit";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_BODY = 8 * 1024;

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * POST /api/carrito { items: [{ variantId, productId }] } → { variants: VariantCheck[] }
 * Precio, tope por stock y disponibilidad de hoy de las variantes del carrito (solo datos públicos del catálogo).
 * Es POST para que nunca se cachee: el carrito tiene que ver el precio y el stock de este momento.
 */
export async function POST(request: NextRequest) {
  // 60 revisiones por minuto por IP: el carrito revisa al cargar, al cambiar y al abrirse; frena el barrido automático
  const limit = rateLimit(`carrito:${ipFrom(request.headers)}`, 60, 60_000);
  if (!limit.ok) {
    return Response.json({ error: "Demasiadas consultas" }, { status: 429, headers: { ...NO_STORE, "Retry-After": String(limit.retryAfter) } });
  }

  // 50 líneas entran de sobra en 8 KB; más es abuso
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) {
    return Response.json({ error: "Pedido demasiado grande" }, { status: 413, headers: NO_STORE });
  }
  const text = await request.text().catch(() => "");
  const lines = text.length <= MAX_BODY ? parseCartCheckRequest(parseJson(text)) : null;
  if (!lines) return Response.json({ error: "Pedido inválido" }, { status: 400, headers: NO_STORE });

  try {
    return Response.json({ variants: await checkCart(lines) }, { headers: NO_STORE });
  } catch (error) {
    // Sin base no se puede confirmar nada: el carrito sigue con lo guardado (nunca se informa "no disponible")
    console.error("Carrito: no se pudo revisar contra el catálogo", error);
    return Response.json({ error: "No se pudo revisar el carrito" }, { status: 503, headers: NO_STORE });
  }
}
