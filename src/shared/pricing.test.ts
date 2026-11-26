import { describe, expect, it } from "vitest";
import { adjustedTotal, applyAdjustment, badgePct, discountPct, marginOf, priceFromCost, roundCents } from "./pricing";
import { formatQuantity, parseDecimal, parseMoney } from "./format";

describe("precios de la lista del local", () => {
  it("calcula efectivo y lista igual que el Excel", () => {
    // COM001: costo 35.300, ganancia 53 % → efectivo $75.110, lista $93.887,50
    expect(priceFromCost(35300, 53, -20)).toEqual({ cashPrice: 75110, listPrice: 93887.5 });
    // ACC001: costo 5.300, ganancia 60 % → $13.250 / $16.562,50
    expect(priceFromCost(5300, 60, -20)).toEqual({ cashPrice: 13250, listPrice: 16562.5 });
    // MAT004: costo 19.057,50, ganancia 42 % → $32.860 / $41.075
    expect(priceFromCost(19057.5, 42, -20)).toEqual({ cashPrice: 32860, listPrice: 41075 });
  });

  it("no calcula sin costo o con ganancia inválida", () => {
    expect(priceFromCost(0, 50, -20)).toBeNull();
    expect(priceFromCost(1000, 100, -20)).toBeNull();
    expect(priceFromCost(1000, -1, -20)).toBeNull();
  });

  it("cada forma de pago ajusta sobre la lista", () => {
    expect(applyAdjustment(93887.5, -20)).toBe(75110);
    // −14.083,125 se redondea a −14.083,13, como la base (antes daba 79.804,38 y la venta guardaba ,37)
    expect(applyAdjustment(93887.5, -15)).toBe(79804.37);
    expect(applyAdjustment(93887.5, -10)).toBe(84498.75);
    expect(applyAdjustment(93887.5, 0)).toBe(93887.5);
  });

  it("calcula la ganancia real de un precio puesto a mano", () => {
    expect(marginOf(93887.5, 35300, -20)).toBe(53);
    expect(marginOf(0, 100, -20)).toBeNull();
  });
});

describe("cantidades", () => {
  it("muestra unidades enteras y kg con hasta 3 decimales", () => {
    expect(formatQuantity(3, "unidad")).toBe("3");
    expect(formatQuantity(0.25, "kg")).toBe("0,25 kg");
    expect(formatQuantity(7.125, "kg")).toBe("7,125 kg");
    expect(formatQuantity(-2, "kg", { signed: true })).toBe("−2 kg");
    expect(formatQuantity(5, "unidad", { signed: true })).toBe("+5");
  });

  it("lee números con coma o punto decimal", () => {
    expect(parseDecimal("0,25")).toBe(0.25);
    expect(parseDecimal("1.5")).toBe(1.5);
    expect(parseDecimal(" 12 ")).toBe(12);
    expect(parseDecimal("")).toBeNaN();
    expect(parseDecimal("abc")).toBeNaN();
  });
});

describe("redondeo a centavos igual que la base", () => {
  it("la mitad se aleja del cero, como round(x, 2) de Postgres", () => {
    expect(roundCents(-688.125)).toBe(-688.13);
    expect(roundCents(688.125)).toBe(688.13);
    expect(roundCents(1.005)).toBe(1.01);
    expect(roundCents(2.675)).toBe(2.68);
    expect(roundCents(-0.004)).toBe(0);
    expect(Object.is(roundCents(-0.004), -0)).toBe(false);
  });

  it("el precio por forma de pago es lista + ajuste redondeado (create_sale)", () => {
    // Aguantadora Suave: lista $4.587,50 por Transferencia (−15 %) → la venta guarda $3.899,37
    expect(applyAdjustment(4587.5, -15)).toBe(3899.37);
    expect(adjustedTotal(4587.5, -15)).toEqual({ adjustment: -688.13, total: 3899.37 });
    expect(applyAdjustment(93887.5, -20)).toBe(75110);
    expect(applyAdjustment(1000, 0)).toBe(1000);
  });
});

describe("montos escritos a mano", () => {
  it("lee el punto de miles como lo muestra formatMoney", () => {
    expect(parseMoney("1.500")).toBe(1500);
    expect(parseMoney("152.710")).toBe(152710);
    expect(parseMoney("1.234.567")).toBe(1234567);
    expect(parseMoney("1.500,50")).toBe(1500.5);
    expect(parseMoney("$ 1.500")).toBe(1500);
    expect(parseMoney("$12.500,5")).toBe(12500.5);
  });

  it("sigue aceptando montos sin separador de miles", () => {
    expect(parseMoney("1500")).toBe(1500);
    expect(parseMoney("1500,5")).toBe(1500.5);
    expect(parseMoney("1500.5")).toBe(1500.5);
    expect(parseMoney("1.50")).toBe(1.5);
    expect(parseMoney(" 0,25 ")).toBe(0.25);
  });

  it("devuelve NaN si no es un monto", () => {
    expect(parseMoney("")).toBeNaN();
    expect(parseMoney("abc")).toBeNaN();
    expect(parseMoney("1.5.0")).toBeNaN();
    expect(parseMoney("1,500,50")).toBeNaN();
    expect(parseMoney("NaN")).toBeNaN();
  });
});

describe("fechas", () => {
  it("formatea en hora argentina, 24 h y con espacios comunes", async () => {
    const { formatDateTime } = await import("./format");
    const text = formatDateTime("2026-10-18T21:05:00Z");
    expect(text).toBe("18/10/2026, 18:05");
    expect(text).not.toMatch(/[\u202f\u00a0]/);
  });
});

describe("porcentaje de descuento que se muestra en la web", () => {
  it("nunca muestra 100 % aunque el redondeo llegue", () => {
    // $4.587,50 → $22 es 99,5 %: antes se veía "-100%"
    expect(discountPct(22, 4587.5)).toBe(99);
    expect(badgePct(100)).toBe(99);
  });

  it("mantiene el redondeo de siempre en los demás casos", () => {
    expect(discountPct(30000, 38500)).toBe(22);
    expect(discountPct(5500, 6662.5)).toBe(17);
    expect(discountPct(10234, 11275)).toBe(9);
    expect(badgePct(22)).toBe(22);
  });

  it("sin precio anterior o sin rebaja no hay descuento", () => {
    expect(discountPct(1000, null)).toBeNull();
    expect(discountPct(1000, 1000)).toBeNull();
    expect(discountPct(1200, 1000)).toBeNull();
    expect(badgePct(null)).toBeNull();
    expect(badgePct(0)).toBeNull();
  });
});
