import { describe, expect, it } from "vitest";
import { fetchAll } from "./fetch-all";

/** Tabla de mentira que, como PostgREST, nunca devuelve más de 1000 filas por pedido. */
const table = (size: number) => {
  const all = Array.from({ length: size }, (_, i) => i);
  return async (from: number, to: number) => ({ data: all.slice(from, Math.min(to + 1, from + 1000)), error: null });
};

describe("fetchAll", () => {
  it.each([0, 1, 1000, 2500])("trae las %i filas aunque la base entregue de a 1000", async (size) => {
    const rows = await fetchAll(table(size));
    expect(rows).toHaveLength(size);
    expect(new Set(rows).size).toBe(size);
  });

  it("corta en el tope pedido", async () => {
    expect(await fetchAll(table(5000), 2300)).toHaveLength(2300);
  });

  it("si una tanda falla, falla todo: un total a medias sería un número equivocado", async () => {
    const page = table(3000);
    const broken = async (from: number, to: number) => (from >= 1000 ? { data: null, error: new Error("corte") } : page(from, to));
    await expect(fetchAll(broken)).rejects.toThrow("corte");
  });
});
