import type { NextRequest } from "next/server";
import { createPublicClient } from "@/back/shared/supabase/public";
import { ipFrom, rateLimit } from "@/shared/rate-limit";

/**
 * GET /api/keep-alive → hace una consulta mínima a Supabase para que el proyecto no se pause.
 *
 * En el plan Free, Supabase pausa el proyecto después de 7 días sin actividad. El cron de Vercel
 * (vercel.json) llama a esta ruta una vez por día. Si está configurada CRON_SECRET en Vercel, el cron
 * la manda sola como "Authorization: Bearer …" y la ruta rechaza cualquier otro pedido.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ ok: false, error: "No autorizado" }, { status: 401 });
  }
  // Sin secreto configurado queda abierta: igual se limita para que no sirva para cargar la base
  if (!secret && !rateLimit(`keep-alive:${ipFrom(request.headers)}`, 5, 60_000).ok) {
    return Response.json({ ok: false, error: "Demasiados pedidos" }, { status: 429 });
  }

  // Una fila de la vista pública de datos del local: lo más liviano que pasa por la base de verdad
  const { error } = await createPublicClient().from("public_store_info").select("name").limit(1);
  if (error) {
    console.error("keep-alive: Supabase respondió con error", error.message);
    return Response.json({ ok: false, error: "Supabase no respondió bien" }, { status: 502 });
  }
  return Response.json({ ok: true, at: new Date().toISOString() }, { headers: { "Cache-Control": "no-store" } });
}
