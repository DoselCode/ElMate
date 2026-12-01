import type { XlsxSheet } from "@/back/shared/xlsx";
import { formatDateTime } from "@/shared/format";
import type { IncomeMonth, MovementFilters, MovementRow, MovementType } from "@/shared/types";

/** Planillas que se descargan desde el panel. Funciones puras: reciben las filas ya leídas. */

const STORE = "El Mate";

const MOVEMENT_LABELS: Record<MovementType, string> = {
  ingreso: "Ingreso",
  venta: "Venta",
  ajuste: "Ajuste",
  anulacion: "Anulación",
};

const SOURCE_LABELS: Record<IncomeMonth["source"], string> = {
  sistema: "Sistema",
  historial: "Planilla",
  ambos: "Planilla + sistema",
  "sin datos": "Sin datos",
};

const monthName = new Intl.DateTimeFormat("es-AR", { month: "long", timeZone: "UTC" });
const nameOf = (m: string) => {
  const n = monthName.format(new Date(`${m}T00:00:00Z`));
  return n.charAt(0).toUpperCase() + n.slice(1);
};
const round2 = (n: number) => Math.round(n * 100) / 100;
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("es-AR")} ${n === 1 ? one : many}`;

export function movementsSheet(
  rows: MovementRow[],
  { filters, generatedAt = new Date(), truncated = false }: { filters: Pick<MovementFilters, "q" | "type">; generatedAt?: Date; truncated?: boolean },
): XlsxSheet {
  const applied = [
    filters.type && `tipo ${MOVEMENT_LABELS[filters.type]}`,
    filters.q && `búsqueda “${filters.q}”`,
  ].filter(Boolean);

  return {
    name: "Movimientos",
    title: "Movimientos de stock",
    subtitle: [
      STORE,
      `Generado el ${formatDateTime(generatedAt)}`,
      plural(rows.length, "movimiento", "movimientos"),
      applied.length ? `Filtros: ${applied.join(", ")}` : "Sin filtros",
    ].join("   ·   "),
    columns: [
      { header: "Fecha y hora", format: "datetime", width: 17, align: "center" },
      { header: "Producto", width: 34 },
      { header: "Variante", width: 16 },
      { header: "Código", width: 13 },
      { header: "Tipo", width: 12, align: "center" },
      { header: "Cantidad", format: "signed", width: 11 },
      { header: "Unidad", width: 9, align: "center" },
      { header: "Stock resultante", format: "number", width: 12 },
      { header: "Ticket", format: "ticket", width: 9, align: "center" },
      { header: "Motivo", width: 36 },
      { header: "Usuario", width: 18 },
    ],
    rows: rows.map((m) => [
      new Date(m.created_at),
      m.product_name,
      m.variant_label,
      m.sku,
      MOVEMENT_LABELS[m.type] ?? m.type,
      Number(m.quantity),
      m.unit === "kg" ? "kg" : "unidad",
      Number(m.stock_after),
      m.ticket_number,
      m.reason,
      m.created_by_name,
    ]),
    notes: [
      "Cantidad: en verde lo que entró al stock y en rojo lo que salió. Stock resultante: lo que quedó después de cada movimiento.",
      ...(truncated ? [`Se incluyeron solo los ${plural(rows.length, "movimiento", "movimientos")} más recientes: filtrá por tipo o producto para ver los anteriores.`] : []),
    ],
  };
}

/** Un mes por fila, con una columna por cada forma de pago que aparece en el año. */
export function incomeSheet(
  year: number,
  months: IncomeMonth[],
  { generatedAt = new Date(), currentMonth }: { generatedAt?: Date; currentMonth?: string } = {},
): XlsxSheet {
  const yearTotal = (name: string) => months.reduce((s, m) => s + (m.byMethod.find((b) => b.name === name)?.total ?? 0), 0);
  // Las formas de pago, de la que más facturó a la que menos
  const methods = [...new Set(months.flatMap((m) => m.byMethod.map((b) => b.name)))].sort((a, b) => yearTotal(b) - yearTotal(a));
  const marginOf = (m: IncomeMonth) => (m.cost !== null && m.systemTotal > 0 ? round2(m.systemTotal - m.cost) : null);
  const sum = (pick: (m: IncomeMonth) => number) => round2(months.reduce((s, m) => s + pick(m), 0));
  const margins = months.map(marginOf).filter((v): v is number => v !== null);

  return {
    name: `Ingresos ${year}`,
    title: `Ingresos ${year}`,
    subtitle: [STORE, `Generado el ${formatDateTime(generatedAt)}`, "Montos en pesos argentinos"].join("   ·   "),
    columns: [
      { header: "Mes", width: 13 },
      { header: "Efectivo", format: "money", width: 16 },
      { header: "Otras formas de pago", format: "money", width: 16 },
      { header: "Total", format: "money", width: 17 },
      { header: "Ganancia", format: "money", width: 16 },
      { header: "Cantidad de ventas", format: "integer", width: 11 },
      { header: "Origen de los datos", width: 18, align: "center" },
      ...methods.map((name) => ({ header: name, format: "money" as const, width: 15, group: "Detalle por forma de pago (ventas del sistema)" })),
    ],
    rows: months.map((m) => {
      const empty = m.source === "sin datos";
      const future = currentMonth !== undefined && m.month > currentMonth;
      return [
        nameOf(m.month),
        empty ? null : m.cash,
        empty ? null : m.other,
        empty ? null : m.total,
        marginOf(m),
        m.salesCount || null,
        empty && future ? null : SOURCE_LABELS[m.source],
        ...methods.map((name) => m.byMethod.find((b) => b.name === name)?.total ?? null),
      ];
    }),
    muted: months.map((m) => m.source === "sin datos"),
    footer: [
      `Total ${year}`,
      sum((m) => m.cash),
      sum((m) => m.other),
      sum((m) => m.total),
      margins.length ? round2(margins.reduce((s, v) => s + v, 0)) : null,
      sum((m) => m.salesCount) || null,
      null,
      ...methods.map((name) => round2(yearTotal(name))),
    ],
    notes: [
      "Origen “Planilla”: totales cargados de la planilla de ingresos anterior al sistema (solo efectivo y otras formas, sin detalle).",
      "Ganancia: ventas registradas en el sistema menos el costo de lo vendido. No se calcula para los meses que vienen de la planilla.",
    ],
  };
}
