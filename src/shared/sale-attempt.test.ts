import { describe, expect, it } from "vitest";
import { saleAttempt } from "./sale-attempt";

const ids = () => {
  let n = 0;
  return () => `id-${++n}`;
};

describe("saleAttempt", () => {
  it("reintentar la misma venta usa el mismo identificador", () => {
    const newId = ids();
    const first = saleAttempt(null, { items: [1] }, newId);
    expect(saleAttempt(first, { items: [1] }, newId).id).toBe(first.id);
  });

  it("si la venta cambió, es otra", () => {
    const newId = ids();
    const first = saleAttempt(null, { items: [1] }, newId);
    expect(saleAttempt(first, { items: [1, 2] }, newId).id).not.toBe(first.id);
  });
});
