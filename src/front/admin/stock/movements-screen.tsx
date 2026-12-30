import { Suspense } from "react";
import { MicrosoftExcelLogo } from "@phosphor-icons/react/dist/ssr";
import { TableSkeleton } from "@/front/admin/layout/panel-loading";
import { Badge } from "@/front/shared/ui/badge";
import { buttonClass } from "@/front/shared/ui/button";
import { AutoFilterForm } from "@/front/shared/ui/auto-filter-form";
import { EmptyState, LoadError } from "@/front/shared/ui/empty-state";
import { inputClass } from "@/front/shared/ui/field";
import { FilterField } from "@/front/shared/ui/filter-field";
import { Pagination } from "@/front/shared/ui/pagination";
import { formatDateTime, formatQuantity } from "@/shared/format";
import { buildQuery, PAGE_SIZE } from "@/shared/query";
import type { MovementFilters, MovementRow, MovementType, Paged } from "@/shared/types";

const TYPES: Record<MovementType, { label: string; tone: "success" | "neutral" | "warning" }> = {
  ingreso: { label: "Ingreso", tone: "success" },
  venta: { label: "Venta", tone: "neutral" },
  ajuste: { label: "Ajuste", tone: "warning" },
  anulacion: { label: "Anulación", tone: "neutral" },
};

/** Historial de movimientos de stock. Recibe los datos ya cargados desde back/admin/stock/queries. */
export function MovementsScreen({ list, filters }: { list: Promise<Paged<MovementRow>>; filters: MovementFilters }) {
  const { q, type, page } = filters;
  const hasFilters = Boolean(q || type);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Movimientos de stock</h1>
          <p className="mt-1 text-sm text-muted">
            Registro de todo lo que entró y salió. No se puede editar ni borrar: las correcciones se hacen con un ajuste.
          </p>
        </div>
        {/* <a> y no <Link>: es una descarga, no una navegación. Exporta todo lo filtrado, no solo esta página */}
        <a href={`/admin/stock/movements/excel${buildQuery({ q, type })}`} download className={buttonClass("secondary")}>
          <MicrosoftExcelLogo size={18} weight="bold" aria-hidden /> Exportar a Excel
        </a>
      </header>

      <AutoFilterForm action="/admin/stock/movements" hasFilters={hasFilters}>
        <FilterField id="q" label="Buscar" className="min-w-56 flex-1">
          <input id="q" name="q" type="search" defaultValue={q} placeholder="Producto o código" className={inputClass} />
        </FilterField>
        <FilterField id="type" label="Tipo">
          <select id="type" name="type" defaultValue={type} className={inputClass}>
            <option value="">Todos</option>
            {Object.entries(TYPES).map(([value, { label }]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </FilterField>
      </AutoFilterForm>

      {/* Sin key: al filtrar, la tabla anterior queda a la vista hasta que llegan las filas nuevas (sin esqueleto) */}
      <div data-nav-results className="space-y-6">
        <Suspense fallback={<TableSkeleton />}>
          <MovementsResults list={list} hasFilters={hasFilters} page={page} q={q} type={type} />
        </Suspense>
      </div>
    </div>
  );
}

async function MovementsResults({
  list: pending,
  hasFilters,
  page,
  q,
  type,
}: {
  list: Promise<Paged<MovementRow>>;
  hasFilters: boolean;
  page: number;
  q: string;
  type: MovementFilters["type"];
}) {
  const list = await pending;
  if (list.error) return <LoadError text="No se pudo cargar el historial. Probá recargar la página." />;
  if (list.rows.length === 0) {
    return (
      <EmptyState
        title={hasFilters ? "No hay movimientos con esos filtros" : "Todavía no hay movimientos"}
        text="Los ingresos, ventas y ajustes de stock van a aparecer acá."
      />
    );
  }
  return (
    <>
      <MovementsTable rows={list.rows} />
      <Pagination basePath="/admin/stock/movements" page={page} pageSize={PAGE_SIZE} total={list.total} params={{ q, type }} />
    </>
  );
}

function MovementsTable({ rows }: { rows: MovementRow[] }) {
  return (
    <div className="overflow-x-auto rounded-[var(--radius-card)] bg-surface shadow-sm">
      <table className="w-full min-w-[760px] border-collapse text-left text-sm">
        <caption className="sr-only">Historial de movimientos de stock</caption>
        <thead>
          <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
            <th scope="col" className="px-5 py-3.5 font-bold">Fecha</th>
            <th scope="col" className="px-3 py-3.5 font-bold">Producto</th>
            <th scope="col" className="px-3 py-3.5 font-bold">Tipo</th>
            <th scope="col" className="px-3 py-3.5 text-right font-bold">Cantidad</th>
            <th scope="col" className="px-3 py-3.5 text-right font-bold">Stock resultante</th>
            <th scope="col" className="px-3 py-3.5 font-bold">Detalle</th>
            <th scope="col" className="px-5 py-3.5 font-bold">Usuario</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.id} className="border-b border-dashed border-border last:border-0">
              <td className="whitespace-nowrap px-5 py-3 text-muted">{formatDateTime(m.created_at)}</td>
              <td className="px-3 py-3">
                <p className="font-semibold">{m.product_name}</p>
                <p className="text-xs text-muted">
                  {m.variant_label && <span>{m.variant_label} · </span>}
                  <span className="font-mono">{m.sku}</span>
                </p>
              </td>
              <td className="px-3 py-3">
                <Badge tone={TYPES[m.type].tone}>{TYPES[m.type].label}</Badge>
              </td>
              <td className={`px-3 py-3 text-right font-semibold tabular-nums ${m.quantity > 0 ? "text-success" : "text-danger"}`}>
                {formatQuantity(m.quantity, m.unit, { signed: true })}
              </td>
              <td className="px-3 py-3 text-right tabular-nums">{formatQuantity(m.stock_after, m.unit)}</td>
              <td className="px-3 py-3 text-muted">
                {m.ticket_number ? `Ticket #${m.ticket_number}` : m.reason || "—"}
                {m.ticket_number && m.reason ? ` · ${m.reason}` : ""}
              </td>
              <td className="px-5 py-3 text-muted">{m.created_by_name ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
