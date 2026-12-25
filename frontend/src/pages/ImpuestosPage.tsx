import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { BrokerBadge, BrokerLogoTile } from "../components/BrokerBrand";
import { DotMatrixIcon } from "../components/DotMatrixIcon";
import { SortableTh, type SortDir } from "../components/SortableTh";
import { api } from "../lib/api";
import type { ThemeMode } from "../lib/chartTheme";
import {
  brokerLabel,
  deltaTone,
  formatMoney,
  formatNumber,
  formatShortDate,
} from "../lib/format";

type SaleSortKey =
  | "asset_name"
  | "broker"
  | "acquired_at"
  | "sold_at"
  | "quantity"
  | "cost_basis_base"
  | "proceeds_base"
  | "realized_pnl_base";

type DivSortKey = "broker" | "dividends" | "interest" | "taxes" | "fees";

interface ImpuestosPageProps {
  baseCurrency: string;
  theme?: ThemeMode;
}

export function ImpuestosPage({ baseCurrency, theme = "dark" }: ImpuestosPageProps) {
  const [year, setYear] = useState<string>("2026");
  const [tab, setTab] = useState<"resumen" | "ventas" | "dividendos">("resumen");

  const [saleSortKey, setSaleSortKey] = useState<SaleSortKey>("sold_at");
  const [saleSortDir, setSaleSortDir] = useState<SortDir>("desc");

  const [divSortKey, setDivSortKey] = useState<DivSortKey>("interest");
  const [divSortDir, setDivSortDir] = useState<SortDir>("desc");

  const yearNum = year === "all" ? null : Number(year);
  const realizedQ = useQuery({
    queryKey: ["realized", year, baseCurrency],
    queryFn: () => api.getRealized(yearNum, baseCurrency),
  });
  const incomeQ = useQuery({
    queryKey: ["income", baseCurrency],
    queryFn: () => api.getIncome(baseCurrency),
  });

  function onSortSales(key: SaleSortKey) {
    if (saleSortKey === key) setSaleSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSaleSortKey(key);
      setSaleSortDir(key === "asset_name" || key === "broker" ? "asc" : "desc");
    }
  }

  function onSortDivs(key: DivSortKey) {
    if (divSortKey === key) setDivSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setDivSortKey(key);
      setDivSortDir(key === "broker" ? "asc" : "desc");
    }
  }

  const sortedSales = useMemo(() => {
    const list = realizedQ.data?.sales ?? [];
    const mult = saleSortDir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (saleSortKey) {
        case "asset_name":
          return (a.asset_name || a.asset).localeCompare(b.asset_name || b.asset, "es") * mult;
        case "broker":
          return brokerLabel(a.broker).localeCompare(brokerLabel(b.broker), "es") * mult;
        case "acquired_at":
          return a.acquired_at.localeCompare(b.acquired_at) * mult;
        case "sold_at":
          return a.sold_at.localeCompare(b.sold_at) * mult;
        default:
          return (Number(a[saleSortKey]) - Number(b[saleSortKey])) * mult;
      }
    });
  }, [realizedQ.data, saleSortKey, saleSortDir]);

  const sortedDivRows = useMemo(() => {
    const entries = Object.entries(incomeQ.data?.by_broker ?? {}).map(([brk, vals]) => ({
      broker: brk,
      ...vals,
    }));
    const mult = divSortDir === "asc" ? 1 : -1;
    return entries.sort((a, b) => {
      if (divSortKey === "broker") {
        return brokerLabel(a.broker).localeCompare(brokerLabel(b.broker), "es") * mult;
      }
      return (Number(a[divSortKey]) - Number(b[divSortKey])) * mult;
    });
  }, [incomeQ.data, divSortKey, divSortDir]);

  function exportCsv() {
    if (!sortedSales.length) return;
    const header = [
      "Nombre",
      "Ticker/ISIN",
      "ISIN",
      "Broker",
      "Fecha compra",
      "Fecha venta",
      "Cantidad",
      "Coste FIFO",
      "Ingreso neto",
      "Comision",
      "Plusvalia/Minusvalia",
    ];
    const lines = [
      header.join(","),
      ...sortedSales.map((s) =>
        [
          `"${(s.asset_name || s.asset).replace(/"/g, '""')}"`,
          s.asset,
          s.isin ?? "",
          s.broker,
          s.acquired_at.slice(0, 10),
          s.sold_at.slice(0, 10),
          s.quantity,
          s.cost_basis_base,
          s.proceeds_base,
          s.fee_base,
          s.realized_pnl_base,
        ].join(","),
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `trackit_ventas_fifo_${year}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (realizedQ.isError || incomeQ.isError) {
    return (
      <section className="surface-card flex flex-col items-center justify-center gap-4 p-8 text-center">
        <p className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
          No se pudieron cargar los datos fiscales.
        </p>
        <p className="max-w-md text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Comprueba tu conexión e inténtalo de nuevo.
        </p>
        <button
          type="button"
          onClick={() => {
            void realizedQ.refetch();
            void incomeQ.refetch();
          }}
          className="primary-btn"
        >
          Reintentar
        </button>
      </section>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Header & Controls */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
            Impuestos
          </h1>
          <p className="mt-0.5 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Cálculo orientativo FIFO.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={year}
            onChange={(e) => setYear(e.target.value)}
            aria-label="Seleccionar año"
            className="control-pill"
          >
            <option value="2026">2026</option>
            <option value="2025">2025</option>
            <option value="2024">2024</option>
            <option value="all">Todo</option>
          </select>

          <button
            type="button"
            disabled={sortedSales.length === 0}
            onClick={exportCsv}
            className="control-pill inline-flex items-center gap-2 hover:bg-light-surface-container-low disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-dark-surface-container-high"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Exportar CSV</span>
          </button>
        </div>
      </div>

      {/* Horizontal Underline Tabs */}
      <div
        role="tablist"
        aria-label="Vistas de impuestos"
        className="flex flex-wrap items-center gap-6 border-b border-light-outline-variant dark:border-dark-outline-variant"
      >
        {[
          { id: "resumen", label: "Resumen" },
          { id: "ventas", label: "Ventas" },
          { id: "dividendos", label: "Dividendos e intereses" },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id as typeof tab)}
            className={`border-b-2 pb-3 font-label text-label-lg transition-colors duration-state-change ${
              tab === t.id
                ? "border-light-primary text-light-on-surface dark:border-dark-primary dark:text-dark-on-surface"
                : "border-transparent text-light-on-surface-variant hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "resumen" && (
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <article className="surface-card flex h-full flex-col justify-between gap-4 p-6">
            <header className="flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface">
              <DotMatrixIcon variant="tax" />
              <h2 className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Resultado ventas
              </h2>
            </header>
            <div className="flex flex-col gap-1">
              <p
                className={`font-headline text-headline-lg tabular-nums ${deltaTone(realizedQ.data?.total_realized_pnl)}`}
              >
                {formatMoney(realizedQ.data?.total_realized_pnl, baseCurrency, true)}
              </p>
              <p className="text-body-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {realizedQ.data?.count ?? 0}{" "}
                {(realizedQ.data?.count ?? 0) === 1 ? "venta" : "ventas"} · FIFO
              </p>
            </div>
          </article>

          <article className="surface-card flex h-full flex-col justify-between gap-4 p-6">
            <header className="flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface">
              <DotMatrixIcon variant="dividend" />
              <h2 className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Dividendos
              </h2>
            </header>
            <div className="flex flex-col gap-1">
              <p className="font-headline text-headline-lg tabular-nums text-light-gain dark:text-dark-gain">
                {formatMoney(incomeQ.data?.totals.dividends, baseCurrency)}
              </p>
              <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Total histórico
              </p>
            </div>
          </article>

          <article className="surface-card flex h-full flex-col justify-between gap-4 p-6">
            <header className="flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface">
              <DotMatrixIcon variant="interest" />
              <h2 className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Intereses
              </h2>
            </header>
            <div className="flex flex-col gap-1">
              <p className="font-headline text-headline-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">
                {formatMoney(incomeQ.data?.totals.interest, baseCurrency)}
              </p>
              <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Total histórico
              </p>
            </div>
          </article>

          <article className="surface-card flex h-full flex-col justify-between gap-4 p-6">
            <header className="flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface">
              <DotMatrixIcon variant="fees" />
              <h2 className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Impuestos
              </h2>
            </header>
            <div className="flex flex-col gap-1">
              <p className="font-headline text-headline-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">
                {formatMoney(incomeQ.data?.totals.taxes, baseCurrency)}
              </p>
              <p className="text-body-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Comisiones: {formatMoney(incomeQ.data?.totals.fees, baseCurrency)}
              </p>
            </div>
          </article>
        </section>
      )}

      {tab === "ventas" && (
        <div className="surface-card overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-light-outline-variant bg-light-surface-container-low/60 dark:border-dark-outline-variant dark:bg-dark-surface-container-high/40">
                <SortableTh label="Activo" sortKey="asset_name" activeKey={saleSortKey} direction={saleSortDir} onSort={onSortSales} className="pl-5" />
                <SortableTh label="Bróker" sortKey="broker" activeKey={saleSortKey} direction={saleSortDir} onSort={onSortSales} />
                <SortableTh label="Compra" sortKey="acquired_at" activeKey={saleSortKey} direction={saleSortDir} onSort={onSortSales} />
                <SortableTh label="Venta" sortKey="sold_at" activeKey={saleSortKey} direction={saleSortDir} onSort={onSortSales} />
                <SortableTh label="Cantidad" sortKey="quantity" activeKey={saleSortKey} direction={saleSortDir} onSort={onSortSales} align="right" />
                <SortableTh label="Coste" sortKey="cost_basis_base" activeKey={saleSortKey} direction={saleSortDir} onSort={onSortSales} align="right" />
                <SortableTh label="Ingreso neto" sortKey="proceeds_base" activeKey={saleSortKey} direction={saleSortDir} onSort={onSortSales} align="right" />
                <SortableTh label="Resultado" sortKey="realized_pnl_base" activeKey={saleSortKey} direction={saleSortDir} onSort={onSortSales} align="right" className="pr-5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
              {sortedSales.map((s, i) => (
                <tr
                  key={`${s.tx_id}-${i}`}
                  className="transition-colors duration-state-change hover:bg-light-surface-container-low/70 dark:hover:bg-dark-surface-container-high/50"
                >
                  <td className="px-5 py-3">
                    <p className="max-w-[220px] truncate text-body-md text-light-on-surface dark:text-dark-on-surface">
                      {s.asset_name || s.asset}
                    </p>
                    <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {[s.ticker, s.isin].filter(Boolean).join(" · ") || s.asset}
                    </p>
                  </td>
                  <td className="px-3 py-3">
                    <BrokerBadge broker={s.broker} theme={theme} />
                  </td>
                  <td className="px-3 py-3 font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {formatShortDate(s.acquired_at)}
                  </td>
                  <td className="px-3 py-3 font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {formatShortDate(s.sold_at)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                    {formatNumber(s.quantity, 6)}
                  </td>
                  <td className="px-3 py-3 text-right text-body-md tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {formatMoney(s.cost_basis_base, baseCurrency)}
                  </td>
                  <td className="px-3 py-3 text-right text-body-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
                    {formatMoney(s.proceeds_base, baseCurrency)}
                  </td>
                  <td
                    className={`px-5 py-3 text-right text-body-md tabular-nums ${deltaTone(s.realized_pnl_base)}`}
                  >
                    {formatMoney(s.realized_pnl_base, baseCurrency, true)}
                  </td>
                </tr>
              ))}
              {sortedSales.length === 0 && !realizedQ.isLoading && (
                <tr>
                  <td
                    colSpan={8}
                    className="px-5 py-10 text-center text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
                  >
                    No hay ventas registradas en este periodo.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === "dividendos" && (
        <div className="flex flex-col gap-2">
          <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Importes acumulados de todo el historial.
          </p>
          <div className="surface-card overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-light-outline-variant bg-light-surface-container-low/60 dark:border-dark-outline-variant dark:bg-dark-surface-container-high/40">
                  <SortableTh label="Bróker" sortKey="broker" activeKey={divSortKey} direction={divSortDir} onSort={onSortDivs} className="pl-5" />
                  <SortableTh label="Dividendos" sortKey="dividends" activeKey={divSortKey} direction={divSortDir} onSort={onSortDivs} align="right" />
                  <SortableTh label="Intereses" sortKey="interest" activeKey={divSortKey} direction={divSortDir} onSort={onSortDivs} align="right" />
                  <SortableTh label="Impuestos" sortKey="taxes" activeKey={divSortKey} direction={divSortDir} onSort={onSortDivs} align="right" />
                  <SortableTh label="Comisiones" sortKey="fees" activeKey={divSortKey} direction={divSortDir} onSort={onSortDivs} align="right" className="pr-5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {sortedDivRows.map((vals) => (
                  <tr
                    key={vals.broker}
                    className="transition-colors duration-state-change hover:bg-light-surface-container-low/70 dark:hover:bg-dark-surface-container-high/50"
                  >
                    <td className="px-5 py-3.5 text-body-md text-light-on-surface dark:text-dark-on-surface">
                      <div className="flex items-center gap-2.5">
                        <BrokerLogoTile broker={vals.broker} size="sm" />
                        <span>{brokerLabel(vals.broker)}</span>
                      </div>
                    </td>
                    <td className="px-3 py-3.5 text-right text-body-md tabular-nums text-light-gain dark:text-dark-gain">
                      {formatMoney(vals.dividends, baseCurrency)}
                    </td>
                    <td className="px-3 py-3.5 text-right text-body-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
                      {formatMoney(vals.interest, baseCurrency)}
                    </td>
                    <td className="px-3 py-3.5 text-right text-body-md tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {formatMoney(vals.taxes, baseCurrency)}
                    </td>
                    <td className="px-5 py-3.5 text-right text-body-md tabular-nums text-light-loss dark:text-dark-loss">
                      {formatMoney(vals.fees, baseCurrency)}
                    </td>
                  </tr>
                ))}
                {sortedDivRows.length === 0 && !incomeQ.isLoading && (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-5 py-10 text-center text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    >
                      Sin dividendos ni intereses registrados.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
