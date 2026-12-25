import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Clock, RefreshCw, Search } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { BrokerBadge } from "../components/BrokerBrand";
import { ChartTooltip, type ChartTooltipEntry } from "../components/ChartTooltip";
import { DotMatrixIcon } from "../components/DotMatrixIcon";
import { PortfolioEvolutionChart } from "../components/PortfolioEvolutionChart";
import { SortableTh, type SortDir } from "../components/SortableTh";
import { api } from "../lib/api";
import { getChartTheme, type ThemeMode } from "../lib/chartTheme";
import {
  CLASS_LABELS,
  brokerColor,
  brokerLabel,
  countryLabel,
  deltaTone,
  formatChartAxisDate,
  formatMoney,
  formatMonthLabel,
  formatNumber,
  formatPct,
  regionLabel,
  sectorLabel,
} from "../lib/format";

type PosSortKey =
  | "name"
  | "price"
  | "quantity"
  | "cost"
  | "value"
  | "delta_amt"
  | "delta_pct"
  | "weight";

interface CarteraPageProps {
  baseCurrency: string;
  theme: ThemeMode;
  initialBroker?: string;
  onOpenAsset: (assetId: string) => void;
}

export function CarteraPage({
  baseCurrency,
  theme,
  initialBroker = "",
  onOpenAsset,
}: CarteraPageProps) {
  const [tab, setTab] = useState<"posiciones" | "analisis">("posiciones");
  const [variationMode, setVariationMode] = useState<"daily" | "total">("total");
  const [method, setMethod] = useState<"fifo" | "avg">("fifo");
  const [search, setSearch] = useState("");
  const [assetClass, setAssetClass] = useState("");
  const [brokerFilter, setBrokerFilter] = useState(initialBroker);
  const [sortKey, setSortKey] = useState<PosSortKey>("value");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [geoView, setGeoView] = useState<"region" | "country">("region");
  const [metaMsg, setMetaMsg] = useState<string | null>(null);

  const qc = useQueryClient();
  const chart = getChartTheme(theme);

  const syncMetaMut = useMutation({
    mutationFn: () => api.syncAssetMetadata(false),
    onSuccess: (res) => {
      setMetaMsg(
        `Clasificación actualizada: ${res.updated} activos revisados` +
          (res.warnings.length > 0 ? ` · ${res.warnings.length} avisos` : "") +
          ".",
      );
      void qc.invalidateQueries({ queryKey: ["diversification"] });
    },
    onError: (err) => {
      setMetaMsg(
        err instanceof Error
          ? err.message
          : "No se pudo actualizar la clasificación de activos.",
      );
    },
  });

  function handleSort(key: PosSortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "name" ? "asc" : "desc");
    }
  }

  const posQ = useQuery({
    queryKey: ["positions", method, baseCurrency],
    queryFn: () => api.getPositions(method, baseCurrency),
  });
  const overviewQ = useQuery({
    queryKey: ["overview", baseCurrency],
    queryFn: () => api.getOverview(baseCurrency),
  });
  const divQ = useQuery({
    queryKey: ["diversification", baseCurrency],
    queryFn: () => api.getDiversification(baseCurrency),
    enabled: tab === "analisis",
  });
  const incQ = useQuery({
    queryKey: ["income", baseCurrency],
    queryFn: () => api.getIncome(baseCurrency),
    enabled: tab === "analisis",
  });
  const reconQ = useQuery({
    queryKey: ["reconciliation"],
    queryFn: () => api.getReconciliation(),
    enabled: tab === "analisis",
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (posQ.data?.positions ?? []).filter((p) => {
      if (assetClass && p.asset_class !== assetClass) return false;
      if (brokerFilter && !(brokerFilter in p.brokers)) return false;
      if (q) {
        const hay = `${p.name} ${p.ticker ?? ""} ${p.isin ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const mult = sortDir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortKey === "name") {
        return a.name.localeCompare(b.name, "es") * mult;
      }
      const valOf = (p: typeof a): number => {
        switch (sortKey) {
          case "price":
            return Number(p.current_price_native) * Number(p.fx_to_base);
          case "quantity":
            return Number(p.quantity);
          case "cost":
            return Number(p.cost_basis_base);
          case "value":
            return Number(p.market_value_base);
          case "delta_amt":
            return Number(
              variationMode === "daily" ? p.daily_change_base : p.unrealized_pnl_base,
            );
          case "delta_pct":
            return Number(
              variationMode === "daily" ? p.daily_change_pct : p.unrealized_pnl_pct,
            );
          case "weight":
            return Number(p.weight_pct);
        }
      };
      return (valOf(a) - valOf(b)) * mult;
    });
  }, [posQ.data, search, assetClass, brokerFilter, sortKey, sortDir, variationMode]);

  const uniqueBrokers = useMemo(() => {
    const s = new Set<string>();
    for (const p of posQ.data?.positions ?? []) {
      for (const b of Object.keys(p.brokers)) s.add(b);
    }
    return Array.from(s).sort();
  }, [posQ.data]);

  const ov = overviewQ.data;
  const openCount = posQ.data?.positions.length ?? 0;
  const headerPnl = method === "fifo" ? ov?.total_unrealized_pnl_fifo : ov?.total_unrealized_pnl_avg;
  const rawIncomeMonths = (incQ.data?.by_month ?? []).slice(-12);
  const incomeSpansMultipleYears =
    rawIncomeMonths.length >= 2 &&
    rawIncomeMonths[0].month.slice(0, 4) !==
      rawIncomeMonths[rawIncomeMonths.length - 1].month.slice(0, 4);
  const incomeChartData = rawIncomeMonths.map((m) => ({
    fullMonth: m.month,
    Dividendos: Number(m.dividends),
    Intereses: Number(m.interest),
  }));
  const reconItems = reconQ.data?.items ?? [];

  if (posQ.isError || overviewQ.isError) {
    return (
      <section className="surface-card flex flex-col items-center justify-center gap-4 p-8 text-center">
        <p className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
          No se pudieron cargar las posiciones de tu cartera.
        </p>
        <p className="max-w-md text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Comprueba tu conexión e inténtalo de nuevo. No se muestran ceros para evitar datos
          engañosos.
        </p>
        <button
          type="button"
          onClick={() => {
            void posQ.refetch();
            void overviewQ.refetch();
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
      {/* Header + Summary + Horizontal Underline Tabs */}
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
              Cartera
            </h1>
            <p className="mt-0.5 text-body-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {tab === "posiciones"
                ? `${formatMoney(ov?.total_market_value, baseCurrency)} invertidos · ${openCount === 1 ? "1 posición" : `${openCount} posiciones`}`
                : openCount === 1
                  ? "1 posición abierta"
                  : `${openCount} posiciones abiertas`}
            </p>
          </div>

          {tab === "posiciones" && (
            <div className="sm:text-right">
              <span className="block font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Abierto ({method === "fifo" ? "FIFO" : "Medio"})
              </span>
              <span className={`font-headline text-title-lg tabular-nums ${deltaTone(headerPnl)}`}>
                {formatMoney(headerPnl, baseCurrency, true)} ({formatPct(ov?.total_unrealized_pct)})
              </span>
            </div>
          )}
        </div>

        {/* Underline Tabs */}
        <div
          role="tablist"
          aria-label="Vistas de cartera"
          className="flex items-center gap-6 border-b border-light-outline-variant dark:border-dark-outline-variant"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "posiciones"}
            onClick={() => setTab("posiciones")}
            className={`border-b-2 pb-3 font-label text-label-lg transition-colors duration-state-change ${
              tab === "posiciones"
                ? "border-light-primary text-light-on-surface dark:border-dark-primary dark:text-dark-on-surface"
                : "border-transparent text-light-on-surface-variant hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface"
            }`}
          >
            Posiciones
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "analisis"}
            onClick={() => setTab("analisis")}
            className={`border-b-2 pb-3 font-label text-label-lg transition-colors duration-state-change ${
              tab === "analisis"
                ? "border-light-primary text-light-on-surface dark:border-dark-primary dark:text-dark-on-surface"
                : "border-transparent text-light-on-surface-variant hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface"
            }`}
          >
            Análisis
          </button>
        </div>
      </div>

      {tab === "posiciones" ? (
        <div className="flex flex-col gap-4">
          {/* Controls */}
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[240px] flex-1 sm:flex-none">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar nombre, ticker o ISIN..."
                  aria-label="Buscar nombre, ticker o ISIN"
                  className="control-pill w-full !pl-10 placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant sm:w-64"
                />
              </div>

              <select
                value={assetClass}
                onChange={(e) => setAssetClass(e.target.value)}
                aria-label="Filtrar por clase de activo"
                className="control-pill"
              >
                <option value="">Todas las clases</option>
                <option value="ETF">ETFs</option>
                <option value="STOCK">Acciones</option>
                <option value="CRYPTO">Cripto</option>
              </select>

              <select
                value={brokerFilter}
                onChange={(e) => setBrokerFilter(e.target.value)}
                aria-label="Filtrar por bróker"
                className="control-pill"
              >
                <option value="">Todos los brókers</option>
                {uniqueBrokers.map((b) => (
                  <option key={b} value={b}>
                    {brokerLabel(b)}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Modo de variación"
                className="inline-flex items-center gap-1 rounded-full bg-light-surface-container-lowest p-1 dark:bg-dark-surface-container"
              >
                <button
                  type="button"
                  aria-pressed={variationMode === "daily"}
                  onClick={() => setVariationMode("daily")}
                  className={`rounded-full px-3 py-1 font-label text-label-md transition-colors duration-state-change ${
                    variationMode === "daily"
                      ? "bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
                      : "text-light-on-surface-variant hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface"
                  }`}
                >
                  Diaria
                </button>
                <button
                  type="button"
                  aria-pressed={variationMode === "total"}
                  onClick={() => setVariationMode("total")}
                  className={`rounded-full px-3 py-1 font-label text-label-md transition-colors duration-state-change ${
                    variationMode === "total"
                      ? "bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
                      : "text-light-on-surface-variant hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface"
                  }`}
                >
                  Total
                </button>
              </div>

              <div
                role="group"
                aria-label="Método de coste"
                className="inline-flex items-center gap-1 rounded-full bg-light-surface-container-lowest p-1 dark:bg-dark-surface-container"
              >
                <button
                  type="button"
                  aria-pressed={method === "fifo"}
                  onClick={() => setMethod("fifo")}
                  className={`rounded-full px-3 py-1 font-label text-label-md transition-colors duration-state-change ${
                    method === "fifo"
                      ? "bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
                      : "text-light-on-surface-variant hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface"
                  }`}
                >
                  FIFO
                </button>
                <button
                  type="button"
                  aria-pressed={method === "avg"}
                  onClick={() => setMethod("avg")}
                  className={`rounded-full px-3 py-1 font-label text-label-md transition-colors duration-state-change ${
                    method === "avg"
                      ? "bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
                      : "text-light-on-surface-variant hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface"
                  }`}
                >
                  Medio
                </button>
              </div>
            </div>
          </div>

          {/* DESKTOP TABLE */}
          <div className="surface-card hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-light-outline-variant bg-light-surface-container-low/60 dark:border-dark-outline-variant dark:bg-dark-surface-container-high/40">
                  <SortableTh label="Activo" sortKey="name" activeKey={sortKey} direction={sortDir} onSort={handleSort} className="pl-5" />
                  <SortableTh label="Precio" sortKey="price" activeKey={sortKey} direction={sortDir} onSort={handleSort} align="right" />
                  <SortableTh label="Cantidad" sortKey="quantity" activeKey={sortKey} direction={sortDir} onSort={handleSort} align="right" />
                  <SortableTh label="Coste" sortKey="cost" activeKey={sortKey} direction={sortDir} onSort={handleSort} align="right" />
                  <SortableTh label="Valor" sortKey="value" activeKey={sortKey} direction={sortDir} onSort={handleSort} align="right" />
                  <SortableTh label={variationMode === "daily" ? "Hoy" : "Total"} sortKey="delta_amt" activeKey={sortKey} direction={sortDir} onSort={handleSort} align="right" />
                  <SortableTh label={variationMode === "daily" ? "Hoy %" : "Total %"} sortKey="delta_pct" activeKey={sortKey} direction={sortDir} onSort={handleSort} align="right" />
                  <SortableTh label="Peso" sortKey="weight" activeKey={sortKey} direction={sortDir} onSort={handleSort} align="right" className="pr-5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {filtered.map((p) => {
                  const deltaAmt =
                    variationMode === "daily" ? p.daily_change_base : p.unrealized_pnl_base;
                  const deltaPct =
                    variationMode === "daily" ? p.daily_change_pct : p.unrealized_pnl_pct;
                  return (
                    <tr
                      key={p.asset_id}
                      onClick={() => onOpenAsset(p.asset_id)}
                      className="cursor-pointer transition-colors duration-state-change hover:bg-light-surface-container-low/70 dark:hover:bg-dark-surface-container-high/50"
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex flex-col gap-1">
                          <span className="max-w-[280px] truncate text-body-md text-light-on-surface dark:text-dark-on-surface">
                            {p.name}
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              {[p.ticker, p.isin].filter(Boolean).join(" · ")}
                            </span>
                            {Object.keys(p.brokers).map((b) => (
                              <BrokerBadge key={b} broker={b} theme={theme} />
                            ))}
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3.5 text-right text-body-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
                        {formatNumber(p.current_price_native, 2)} {p.price_currency}
                      </td>
                      <td className="px-3 py-3.5 text-right text-body-md tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {formatNumber(p.quantity, 4)}
                      </td>
                      <td className="px-3 py-3.5 text-right text-body-md tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {formatMoney(p.cost_basis_base, baseCurrency)}
                      </td>
                      <td className="px-3 py-3.5 text-right text-body-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
                        {formatMoney(p.market_value_base, baseCurrency)}
                      </td>
                      <td className={`px-3 py-3.5 text-right text-body-md tabular-nums ${deltaTone(deltaAmt)}`}>
                        {formatMoney(deltaAmt, baseCurrency, true)}
                      </td>
                      <td className={`px-3 py-3.5 text-right text-body-md tabular-nums ${deltaTone(deltaPct)}`}>
                        {formatPct(deltaPct)}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {formatPct(p.weight_pct, false)}
                      </td>
                    </tr>
                  );
                })}
                {filtered.length === 0 && !posQ.isLoading && (
                  <tr>
                    <td
                      colSpan={8}
                      className="px-5 py-10 text-center text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    >
                      No hay posiciones para estos filtros.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* MOBILE COMPACT LIST */}
          <div className="surface-card divide-y divide-light-outline-variant overflow-hidden dark:divide-dark-outline-variant md:hidden">
            <div className="flex items-center justify-between px-4 py-2.5 font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <span>Activo</span>
              <span>Valor · {variationMode === "daily" ? "Hoy" : "Total"}</span>
            </div>
            {filtered.map((p) => {
              const deltaAmt =
                variationMode === "daily" ? p.daily_change_base : p.unrealized_pnl_base;
              const deltaPct =
                variationMode === "daily" ? p.daily_change_pct : p.unrealized_pnl_pct;
              return (
                <button
                  key={p.asset_id}
                  type="button"
                  onClick={() => onOpenAsset(p.asset_id)}
                  className="flex w-full items-center justify-between px-4 py-3.5 text-left transition-colors duration-state-change active:bg-light-surface-container-low dark:active:bg-dark-surface-container-high"
                >
                  <div className="min-w-0 pr-3">
                    <p className="truncate text-body-md font-medium text-light-on-surface dark:text-dark-on-surface">
                      {p.name}
                    </p>
                    <p className="truncate font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {[`${formatNumber(p.quantity, 4)} uds.`, p.ticker || p.isin]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>

                  <div className="shrink-0 text-right tabular-nums">
                    <p className="text-body-md font-medium text-light-on-surface dark:text-dark-on-surface">
                      {formatMoney(p.market_value_base, baseCurrency)}
                    </p>
                    <p className={`text-body-sm ${deltaTone(deltaAmt)}`}>
                      {formatMoney(deltaAmt, baseCurrency, true)} ({formatPct(deltaPct)})
                    </p>
                  </div>
                </button>
              );
            })}
            {filtered.length === 0 && !posQ.isLoading && (
              <p className="px-4 py-8 text-center text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                No hay posiciones para estos filtros.
              </p>
            )}
          </div>
        </div>
      ) : (
        /* TAB: ANÁLISIS */
        <div className="flex flex-col gap-5">
          <PortfolioEvolutionChart
            mode="invested"
            baseCurrency={baseCurrency}
            theme={theme}
            headlineValue={ov?.total_market_value}
            dailyChangeBase={ov?.daily_change_base}
            dailyChangePct={ov?.daily_change_pct}
            subtitle="En inversiones"
          />

          {/* Asset Return vs FX Impact vs Fees */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <article className="surface-card flex flex-col justify-between gap-4 p-6">
              <header className="flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface">
                <DotMatrixIcon variant="trend" />
                <h2 className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Rendimiento activos
                </h2>
              </header>
              <p className={`font-headline text-headline-lg tabular-nums ${deltaTone(ov?.total_asset_return)}`}>
                {formatMoney(ov?.total_asset_return, baseCurrency, true)}
              </p>
            </article>

            <article className="surface-card flex flex-col justify-between gap-4 p-6">
              <header className="flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface">
                <DotMatrixIcon variant="daily" />
                <h2 className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Efecto divisa
                </h2>
              </header>
              <p className={`font-headline text-headline-lg tabular-nums ${deltaTone(ov?.total_fx_impact)}`}>
                {formatMoney(ov?.total_fx_impact, baseCurrency, true)}
              </p>
            </article>

            <article className="surface-card flex flex-col justify-between gap-4 p-6">
              <header className="flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface">
                <DotMatrixIcon variant="fees" />
                <h2 className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Comisiones
                </h2>
              </header>
              <p className="font-headline text-headline-lg tabular-nums text-light-loss dark:text-dark-loss">
                {formatMoney(ov?.total_fees, baseCurrency)}
              </p>
            </article>
          </div>

          {/* Diversification Donuts (Corporate colors for brokers) */}
          <div className="grid gap-4 lg:grid-cols-3">
            {[
              {
                title: "Por clase de activo",
                useBrokerColors: false,
                data: (divQ.data?.by_asset_class ?? []).map((x) => ({
                  ...x,
                  label: CLASS_LABELS[x.key] ?? x.key,
                })),
              },
              {
                title: "Por bróker",
                useBrokerColors: true,
                data: (divQ.data?.by_broker ?? []).map((x) => ({
                  ...x,
                  label: brokerLabel(x.key),
                })),
              },
              {
                title: "Por divisa",
                useBrokerColors: false,
                data: (divQ.data?.by_currency ?? []).map((x) => ({ ...x, label: x.key })),
              },
            ].map((card) => {
              const colorFor = (key: string, idx: number) =>
                card.useBrokerColors
                  ? brokerColor(key, theme)
                  : chart.grayscaleRamp[idx % chart.grayscaleRamp.length];

              return (
                <div key={card.title} className="surface-card p-6">
                  <h3 className="mb-3 font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    {card.title}
                  </h3>
                  {card.data.length === 0 && !divQ.isLoading ? (
                    <p className="py-12 text-center text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Sin datos.
                    </p>
                  ) : (
                    <>
                      <div className="h-44">
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie
                              data={card.data.map((d) => ({
                                name: d.label,
                                value: Number(d.value),
                              }))}
                              dataKey="value"
                              nameKey="name"
                              innerRadius={48}
                              outerRadius={72}
                              paddingAngle={card.data.length > 1 ? 1 : 0}
                              stroke={chart.donutDivider}
                              strokeWidth={card.data.length > 1 ? 1.5 : 0}
                            >
                              {card.data.map((d, idx) => (
                                <Cell key={d.key} fill={colorFor(d.key, idx)} />
                              ))}
                            </Pie>
                            <Tooltip
                              content={(props) => (
                                <ChartTooltip
                                  active={props.active}
                                  payload={
                                    props.payload as ReadonlyArray<ChartTooltipEntry> | undefined
                                  }
                                  formatValue={(v) => formatMoney(v, baseCurrency)}
                                  formatName={(_k, entry) => String(entry.name ?? "")}
                                  markerStyleForKey={() => "dot"}
                                />
                              )}
                            />
                          </PieChart>
                        </ResponsiveContainer>
                      </div>
                      <div className="mt-3 space-y-2 text-body-sm">
                        {card.data.map((d, idx) => (
                          <div key={d.key} className="flex items-center justify-between">
                            <span className="flex items-center gap-2 text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              <span
                                className="h-2.5 w-2.5 shrink-0 rounded-full"
                                style={{
                                  backgroundColor: colorFor(d.key, idx),
                                }}
                              />
                              {d.label}
                            </span>
                            <span className="font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                              {formatPct(d.weight_pct, false)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>

          {/* Deep Diversification / X-Ray (Sector, Geography, ETF Look-through) */}
          <section className="surface-card flex flex-col gap-5 p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  Radiografía de cartera
                </h3>
                <p className="mt-0.5 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Desglose real por sector, geografía y solapes entre tus acciones y ETFs.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {divQ.data?.coverage && (
                  <>
                    <span className="broker-badge font-mono tabular-nums">
                      Sectores: {formatPct(divQ.data.coverage.sector_pct, false)}
                    </span>
                    <span className="broker-badge font-mono tabular-nums">
                      Países: {formatPct(divQ.data.coverage.country_pct, false)}
                    </span>
                  </>
                )}
                <button
                  type="button"
                  disabled={syncMetaMut.isPending}
                  onClick={() => {
                    setMetaMsg(null);
                    syncMetaMut.mutate();
                  }}
                  className="pill-btn inline-flex items-center gap-1.5 px-3 py-1.5 disabled:opacity-60"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${syncMetaMut.isPending ? "animate-spin" : ""}`}
                  />
                  <span>
                    {syncMetaMut.isPending ? "Actualizando..." : "Actualizar clasificación"}
                  </span>
                </button>
              </div>
            </div>

            {metaMsg && (
              <p className="rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3.5 py-2 text-body-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface">
                {metaMsg}
              </p>
            )}

            <div className="grid gap-6 lg:grid-cols-2">
              {/* Sectors */}
              <div className="flex flex-col gap-3">
                <h4 className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                  Por sector (incl. ETFs)
                </h4>
                {(divQ.data?.by_sector ?? []).length === 0 && !divQ.isLoading ? (
                  <p className="py-6 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Sin datos de sectores todavía. Pulsa «Actualizar clasificación».
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {(divQ.data?.by_sector ?? []).map((item, idx) => {
                      const pct = Math.max(0, Math.min(100, Number(item.weight_pct)));
                      return (
                        <div key={item.key} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-body-sm">
                            <span className="truncate text-light-on-surface dark:text-dark-on-surface">
                              {sectorLabel(item.key)}
                            </span>
                            <span className="shrink-0 font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              {formatMoney(item.value, baseCurrency)} ·{" "}
                              <strong className="text-light-on-surface dark:text-dark-on-surface">
                                {formatPct(item.weight_pct, false)}
                              </strong>
                            </span>
                          </div>
                          <div className="h-2 w-full overflow-hidden rounded-full bg-light-surface-container-low dark:bg-dark-surface-container-high">
                            <div
                              className="h-full rounded-full transition-all duration-300"
                              style={{
                                width: `${pct}%`,
                                backgroundColor:
                                  chart.grayscaleRamp[idx % chart.grayscaleRamp.length],
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Geography (Region / Country toggle) */}
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                    Geografía
                  </h4>
                  <div className="inline-flex rounded-full border border-light-outline-variant bg-light-surface-container-low p-0.5 dark:border-dark-outline-variant dark:bg-dark-surface-container-high">
                    <button
                      type="button"
                      onClick={() => setGeoView("region")}
                      className={`rounded-full px-3 py-1 font-label text-[11px] transition-colors ${
                        geoView === "region"
                          ? "bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
                          : "text-light-on-surface-variant hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface"
                      }`}
                    >
                      Regiones
                    </button>
                    <button
                      type="button"
                      onClick={() => setGeoView("country")}
                      className={`rounded-full px-3 py-1 font-label text-[11px] transition-colors ${
                        geoView === "country"
                          ? "bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
                          : "text-light-on-surface-variant hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface"
                      }`}
                    >
                      Países
                    </button>
                  </div>
                </div>

                {((geoView === "region" ? divQ.data?.by_region : divQ.data?.by_country) ?? [])
                  .length === 0 && !divQ.isLoading ? (
                  <p className="py-6 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Sin datos geográficos todavía.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {(
                      (geoView === "region" ? divQ.data?.by_region : divQ.data?.by_country) ?? []
                    )
                      .slice(0, 11)
                      .map((item, idx) => {
                        const pct = Math.max(0, Math.min(100, Number(item.weight_pct)));
                        const label =
                          geoView === "region" ? regionLabel(item.key) : countryLabel(item.key);
                        return (
                          <div key={item.key} className="space-y-1">
                            <div className="flex items-center justify-between gap-2 text-body-sm">
                              <span className="truncate text-light-on-surface dark:text-dark-on-surface">
                                {label}
                              </span>
                              <span className="shrink-0 font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                {formatMoney(item.value, baseCurrency)} ·{" "}
                                <strong className="text-light-on-surface dark:text-dark-on-surface">
                                  {formatPct(item.weight_pct, false)}
                                </strong>
                              </span>
                            </div>
                            <div className="h-2 w-full overflow-hidden rounded-full bg-light-surface-container-low dark:bg-dark-surface-container-high">
                              <div
                                className="h-full rounded-full transition-all duration-300"
                                style={{
                                  width: `${pct}%`,
                                  backgroundColor:
                                    chart.grayscaleRamp[idx % chart.grayscaleRamp.length],
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>
            </div>

            {/* Look-through Underlying Holdings */}
            {(divQ.data?.lookthrough_holdings ?? []).length > 0 && (
              <div className="border-t border-light-outline-variant pt-5 dark:border-dark-outline-variant">
                <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                  <h4 className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                    Exposición real subyacente (Look-through)
                  </h4>
                  {divQ.data?.coverage && (
                    <span className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Cobertura top holdings en ETFs:{" "}
                      <span className="font-mono tabular-nums text-light-on-surface dark:text-dark-on-surface">
                        {formatPct(divQ.data.coverage.etf_lookthrough_pct, false)}
                      </span>
                    </span>
                  )}
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  {(divQ.data?.lookthrough_holdings ?? []).slice(0, 12).map((h) => {
                    const hasDirect = Number(h.direct_value) > 0;
                    const hasEtf = Number(h.etf_value) > 0;
                    const isOverlap = hasDirect && hasEtf;
                    const sourceNames = h.sources.slice(0, 3).map((s) => s.etf).join(", ");
                    return (
                      <div
                        key={h.key}
                        className="surface-subtle flex items-start justify-between gap-3 p-3 text-body-sm"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate font-medium text-light-on-surface dark:text-dark-on-surface">
                              {h.name}
                            </span>
                            {isOverlap && (
                              <span className="rounded-full border border-light-outline bg-light-surface-container-high px-1.5 py-0.5 font-label text-[10px] text-light-on-surface dark:border-dark-outline dark:bg-dark-surface-container-highest dark:text-dark-on-surface">
                                Solape
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 truncate text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {isOverlap
                              ? `Directa ${formatMoney(h.direct_value, baseCurrency)} · ETFs ${formatMoney(h.etf_value, baseCurrency)}${sourceNames ? ` (${sourceNames})` : ""}`
                              : hasEtf
                                ? `Vía ETF${sourceNames ? `: ${sourceNames}` : ""}`
                                : h.symbol}
                          </p>
                        </div>
                        <div className="shrink-0 text-right font-mono tabular-nums">
                          <p className="text-mono-sm font-medium text-light-on-surface dark:text-dark-on-surface">
                            {formatPct(h.weight_pct, false)}
                          </p>
                          <p className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {formatMoney(h.total_value, baseCurrency)}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* Monthly Dividends & Interest */}
          <div className="surface-card p-6">
            <h3 className="mb-4 font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Dividendos e intereses
            </h3>
            <div className="h-56 w-full">
              {incomeChartData.length === 0 && !incQ.isLoading ? (
                <div className="flex h-full items-center justify-center text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Sin dividendos ni intereses registrados.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={incomeChartData}>
                    <CartesianGrid stroke={chart.grid} vertical={false} />
                    <XAxis
                      dataKey="fullMonth"
                      tick={chart.axisFont}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v) =>
                        formatChartAxisDate(
                          `${String(v ?? "")}-01`,
                          "month",
                          incomeSpansMultipleYears,
                        )
                      }
                    />
                    <YAxis tick={chart.axisFont} axisLine={false} tickLine={false} width={44} />
                    <Tooltip
                      content={(props) => (
                        <ChartTooltip
                          active={props.active}
                          label={props.label}
                          payload={props.payload as ReadonlyArray<ChartTooltipEntry> | undefined}
                          formatLabel={formatMonthLabel}
                          formatValue={(v) => formatMoney(v, baseCurrency)}
                          markerStyleForKey={() => "dot"}
                        />
                      )}
                    />
                    <Bar dataKey="Dividendos" stackId="a" fill={chart.primaryBar} />
                    <Bar
                      dataKey="Intereses"
                      stackId="a"
                      fill={chart.secondaryBar}
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          {/* Snapshot Reconciliation */}
          {reconItems.length > 0 && (
            <div className="surface-card p-6">
              <h3 className="mb-4 font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                Cuadre con extractos
              </h3>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {reconItems.map((item, idx) => (
                  <div
                    key={idx}
                    className="surface-subtle flex items-center justify-between gap-2 p-3.5 text-body-sm"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-mono text-mono-md text-light-on-surface dark:text-dark-on-surface">
                        {item.ticker || item.isin}
                      </p>
                      <p
                        title="Calculado / Extracto"
                        className="font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      >
                        {formatNumber(item.computed_qty, 6)} / {formatNumber(item.broker_qty, 6)}
                      </p>
                    </div>
                    <span className="broker-badge shrink-0 gap-1">
                      {item.matched ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Cuadrado
                        </>
                      ) : (
                        <>
                          <Clock className="h-3.5 w-3.5" />
                          Diferencia
                        </>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
