import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Result = { data: unknown; error: unknown; count?: number };
type Table = { rows?: Record<string, unknown>[]; error?: unknown };
const tables: Record<string, Table> = {};

/** Imita lo que importa de PostgREST: filtros encadenados, maybeSingle y el tope de 1000 filas por pedido. */
function query(table: Table) {
  let range: [number, number] = [0, 999];
  let single = false;
  const result = (): Result => {
    if (table.error) return { data: null, error: table.error };
    const rows = table.rows ?? [];
    if (single) return { data: rows[0] ?? null, error: null };
    return { data: rows.slice(range[0], Math.min(range[1] + 1, range[0] + 1000)), error: null, count: rows.length };
  };
  const q: Record<string, unknown> = { then: (ok: (r: Result) => unknown, fail: (e: unknown) => unknown) => Promise.resolve(result()).then(ok, fail) };
  for (const m of ["select", "eq", "gte", "lte", "in", "order", "limit"]) q[m] = () => q;
  q.range = (from: number, to: number) => ((range = [from, to]), q);
  q.maybeSingle = () => ((single = true), q);
  return q;
}

vi.mock("@/back/admin/auth/session", () => ({ requireAdmin: async () => {}, requireStaff: async () => {} }));
vi.mock("@/back/admin/auth/guarded", () => ({
  guarded: (_check: unknown, run: (s: unknown) => unknown) => run({ from: (name: string) => query(tables[name] ?? {}) }),
}));

const { getCashState, getClosedSessions, getIncomeReport, getSales, getSellables } = await import("./queries");

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
});

const down = { error: { message: "corte" } };
const filters = { from: "2026-01-01", to: "2026-12-31", method: "", status: "" as const, page: 1 };

describe("totales con más de 1000 filas", () => {
  it("suma todas las ventas del período", async () => {
    tables.sales = { rows: Array.from({ length: 2500 }, () => ({ total: 10, payment_method_name: "Efectivo" })) };
    const { totals } = await getSales(filters);
    expect(totals).toEqual({ count: 2500, total: 25000, byMethod: [{ name: "Efectivo", total: 25000 }] });
  });

  it("el punto de venta ofrece todas las variantes", async () => {
    tables.stock_overview = { rows: Array.from({ length: 1200 }, (_, i) => ({ variant_id: String(i), price: 1, stock: 1 })) };
    expect(await getSellables()).toHaveLength(1200);
  });
});

describe("un error de lectura no se muestra como cero, vacío o caja cerrada", () => {
  it.each(["income_by_month", "profit_by_month", "income_history"])("ingresos: falla %s", async (table) => {
    tables[table] = down;
    await expect(getIncomeReport(2026)).rejects.toThrow();
  });

  it("ventas: totales", async () => {
    tables.sales = down;
    await expect(getSales(filters)).rejects.toThrow();
  });

  it.each(["registers", "cash_session_summary", "cash_sessions"])("caja: falla %s", async (table) => {
    tables.registers = { rows: [{ id: "r1" }] };
    tables[table] = down;
    await expect(getCashState()).rejects.toThrow();
  });

  it("cajas cerradas", async () => {
    tables.cash_sessions = down;
    await expect(getClosedSessions()).rejects.toThrow();
  });

  it("punto de venta", async () => {
    tables.stock_overview = down;
    await expect(getSellables()).rejects.toThrow();
  });
});
