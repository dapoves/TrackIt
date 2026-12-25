import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, TrendingDown, TrendingUp } from "lucide-react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { BrokerColorDot } from "./BrokerBrand";
import { ChartTooltip, type ChartTooltipEntry } from "./ChartTooltip";
import { api } from "../lib/api";
import { getChartTheme, type ThemeMode } from "../lib/chartTheme";
import {
  brokerColor,
  brokerLabel,
  deltaBadgeTone,
  deltaTone,
  formatChartAxisDate,
  formatChartTooltipDate,
  formatMoney,
  formatPct,
  type ChartDateAxisMode,
} from "../lib/format";

const PERIODS = [
  { id: "1M", label: "1M" },
  { id: "3M", label: "3M" },
  { id: "YTD", label: "YTD" },
  { id: "1Y", label: "1A" },
  { id: "ALL", label: "Todo" },
];

interface PortfolioEvolutionChartProps {
  mode: "total" | "invested";
  baseCurrency: string;
  theme: ThemeMode;
  defaultBenchmark?: string;
  headlineValue?: string | number;
  dailyChangeBase?: string | number;
  dailyChangePct?: string | number;
  subtitle?: string;
  showHeadline?: boolean;
}

export function PortfolioEvolutionChart({
  mode,
  baseCurrency,
  theme,
  defaultBenchmark = "",
  headlineValue,
  dailyChangeBase,
  dailyChangePct,
  subtitle,
  showHeadline = true,
}: PortfolioEvolutionChartProps) {
  const [period, setPeriod] = useState("1Y");
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([]);
  const [benchmark, setBenchmark] = useState<string>(defaultBenchmark);

  const isTotalMode = mode === "total";
  const activeBenchmark = isTotalMode ? "" : benchmark;
  const comparingBenchmark = Boolean(activeBenchmark);

  const chart = getChartTheme(theme);

  const historyQ = useQuery({
    queryKey: ["history", period, baseCurrency, activeBenchmark || "none"],
    queryFn: () => api.getHistory(period, baseCurrency, activeBenchmark || null),
  });

  const brokers = historyQ.data?.brokers ?? [];
  const showAll = selectedAccounts.length === 0;
  const hasInvestments = Boolean(historyQ.data?.has_investments);

  const chartData = useMemo(() => {
    const pts = historyQ.data?.series ?? [];
    return pts.map((pt) => {
      const row: Record<string, string | number | null> = {
        fullDate: pt.date,
        value: Number(isTotalMode ? pt.total : pt.invested),
        no_invest_total: pt.no_invest_total !== null ? Number(pt.no_invest_total) : null,
        net_deployed: Number(pt.net_deployed),
        twr_pct: Number(pt.twr_pct),
      };
      if (pt.benchmark_pct !== undefined) {
        row.benchmark_pct = Number(pt.benchmark_pct);
      }
      const brokerSrc = isTotalMode ? pt.by_broker : pt.invested_by_broker;
      for (const b of brokers) {
        row[b] = Number(brokerSrc[b] ?? 0);
      }
      return row;
    });
  }, [historyQ.data, brokers, isTotalMode]);

  function toggleAccount(broker: string) {
    setSelectedAccounts((prev) =>
      prev.includes(broker) ? prev.filter((x) => x !== broker) : [...prev, broker],
    );
  }

  const series = historyQ.data?.series ?? [];
  const firstPt = series[0];
  const lastPt = series[series.length - 1];

  const xAxisConfig = useMemo<{
    mode: ChartDateAxisMode;
    ticks: string[] | undefined;
    includeYearOnJan: boolean;
  }>(() => {
    if (!firstPt || !lastPt) {
      return { mode: "month", ticks: undefined, includeYearOnJan: false };
    }
    const m1 = /^(\d{4})-(\d{2})-(\d{2})/.exec(firstPt.date);
    const m2 = /^(\d{4})-(\d{2})-(\d{2})/.exec(lastPt.date);
    const startMs = m1 ? new Date(Number(m1[1]), Number(m1[2]) - 1, Number(m1[3])).getTime() : 0;
    const endMs = m2 ? new Date(Number(m2[1]), Number(m2[2]) - 1, Number(m2[3])).getTime() : 0;
    const spanDays = startMs && endMs ? Math.max(0, (endMs - startMs) / 86_400_000) : 0;
    const spansMultipleYears = Boolean(m1 && m2 && m1[1] !== m2[1]);

    const mode: ChartDateAxisMode =
      period === "1M" || period === "3M" || spanDays <= 95
        ? "day"
        : spanDays > 380
          ? "month-year"
          : "month";

    if (mode === "day") {
      return { mode, ticks: undefined, includeYearOnJan: spansMultipleYears };
    }

    const seenMonths = new Set<string>();
    const ticks: string[] = [];
    for (const pt of series) {
      const ym = pt.date.slice(0, 7);
      if (!seenMonths.has(ym)) {
        seenMonths.add(ym);
        ticks.push(pt.date);
      }
    }
    return { mode, ticks, includeYearOnJan: spansMultipleYears };
  }, [series, firstPt, lastPt, period]);

  const computedValue = showAll
    ? headlineValue !== undefined
      ? Number(headlineValue)
      : Number(isTotalMode ? lastPt?.total ?? 0 : lastPt?.invested ?? 0)
    : selectedAccounts.reduce((acc, b) => {
        const src = isTotalMode ? lastPt?.by_broker : lastPt?.invested_by_broker;
        return acc + Number(src?.[b] ?? 0);
      }, 0);

  const periodSummary = useMemo(() => {
    if (comparingBenchmark || series.length < 2 || !firstPt || !lastPt) {
      return null;
    }

    if (showAll) {
      if (!isTotalMode) {
        const startProfit = Number(firstPt.invested) - Number(firstPt.net_deployed);
        const endProfit = Number(lastPt.invested) - Number(lastPt.net_deployed);
        const delta = endProfit - startProfit;
        const netAdded = Math.max(0, Number(lastPt.net_deployed) - Number(firstPt.net_deployed));
        const base = Number(firstPt.invested) + netAdded;
        const pct = base > 0 ? (delta / base) * 100 : null;
        return { delta, pct };
      }
      const startVal = Number(firstPt.total);
      const endVal = Number(lastPt.total);
      const delta = endVal - startVal;
      const pct = startVal > 0 ? (delta / startVal) * 100 : null;
      return { delta, pct };
    }

    // Selected broker(s): compute profit vs. net money invested in those account(s)
    if (firstPt.deployed_by_broker && lastPt.deployed_by_broker) {
      const sumBroker = (src: Record<string, string> | undefined) =>
        selectedAccounts.reduce((acc, b) => acc + Number(src?.[b] ?? 0), 0);
      const startInv = sumBroker(firstPt.invested_by_broker);
      const endInv = sumBroker(lastPt.invested_by_broker);
      const startDep = sumBroker(firstPt.deployed_by_broker);
      const endDep = sumBroker(lastPt.deployed_by_broker);
      const startProfit = startInv - startDep;
      const endProfit = endInv - endDep;
      const delta = endProfit - startProfit;
      const netAdded = Math.max(0, endDep - startDep);
      const base = startInv + netAdded;
      const pct = base > 0 ? (delta / base) * 100 : null;
      return { delta, pct };
    }

    const startVal = selectedAccounts.reduce((acc, b) => {
      const src = isTotalMode ? firstPt.by_broker : firstPt.invested_by_broker;
      return acc + Number(src?.[b] ?? 0);
    }, 0);
    const endVal = selectedAccounts.reduce((acc, b) => {
      const src = isTotalMode ? lastPt.by_broker : lastPt.invested_by_broker;
      return acc + Number(src?.[b] ?? 0);
    }, 0);
    const delta = endVal - startVal;
    const pct = startVal > 0 ? (delta / startVal) * 100 : null;
    return { delta, pct };
  }, [comparingBenchmark, series.length, firstPt, lastPt, showAll, isTotalMode, selectedAccounts]);

  // Determine period sign so the hero line uses green when >= 0 and red when < 0
  const periodPositive = useMemo(() => {
    if (!lastPt) return true;
    if (comparingBenchmark) return Number(lastPt.twr_pct) >= 0;
    if (periodSummary !== null) return periodSummary.delta >= 0;
    return true;
  }, [lastPt, comparingBenchmark, periodSummary]);

  const seriesStroke = periodPositive ? chart.gain : chart.loss;
  const periodLabel = PERIODS.find((p) => p.id === period)?.label ?? period;
  const benchName =
    historyQ.data?.benchmarks_available.find((b) => b.symbol === benchmark)?.name ?? benchmark;
  const showNoInvestLine = isTotalMode && showAll && !comparingBenchmark && hasInvestments;
  const showDeployedLine = !isTotalMode && showAll && !comparingBenchmark && hasInvestments;

  return (
    <section
      aria-label="Evolución patrimonial"
      className="surface-card flex flex-col gap-5 p-5 sm:p-6"
    >
      {/* Header Row: Headline Value + Period & Benchmark Controls */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex flex-col gap-1">
          <p className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {subtitle ??
              (showAll
                ? isTotalMode
                  ? "Patrimonio total"
                  : "Evolución invertida (sin liquidez)"
                : selectedAccounts.length === 1
                  ? brokerLabel(selectedAccounts[0])
                  : `${selectedAccounts.length} cuentas seleccionadas`)}
          </p>

          {showHeadline && (
            <div className="flex flex-wrap items-baseline gap-3">
              <h1 className="font-display text-display-lg-mobile tabular-nums text-light-on-surface dark:text-dark-on-surface sm:text-display-lg">
                {historyQ.isLoading && headlineValue === undefined
                  ? "—"
                  : formatMoney(computedValue, baseCurrency)}
              </h1>
              {!isTotalMode &&
                showAll &&
                dailyChangeBase !== undefined &&
                dailyChangePct !== undefined && (
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-3 py-1 font-label text-label-md tabular-nums ${deltaBadgeTone(dailyChangeBase)}`}
                  >
                    {Number(dailyChangeBase) >= 0 ? (
                      <TrendingUp className="h-3.5 w-3.5" />
                    ) : (
                      <TrendingDown className="h-3.5 w-3.5" />
                    )}
                    {formatMoney(dailyChangeBase, baseCurrency, true)} ({formatPct(dailyChangePct)}) hoy
                  </span>
                )}
            </div>
          )}

          {isTotalMode &&
            showAll &&
            dailyChangeBase !== undefined &&
            dailyChangePct !== undefined && (
              <div className="mt-0.5">
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1 font-label text-label-md tabular-nums ${deltaBadgeTone(dailyChangeBase)}`}
                >
                  {Number(dailyChangeBase) >= 0 ? (
                    <TrendingUp className="h-3.5 w-3.5" />
                  ) : (
                    <TrendingDown className="h-3.5 w-3.5" />
                  )}
                  {formatMoney(dailyChangeBase, baseCurrency, true)} ({formatPct(dailyChangePct)}) hoy
                </span>
              </div>
            )}

          {comparingBenchmark && lastPt && (
            <p className="text-body-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Rentabilidad ({periodLabel}):{" "}
              <span className={deltaTone(lastPt.twr_pct)}>
                Tu cartera {formatPct(lastPt.twr_pct)}
              </span>{" "}
              vs.{" "}
              <span className="text-light-on-surface dark:text-dark-on-surface">
                {benchName} {formatPct(lastPt.benchmark_pct)}
              </span>
            </p>
          )}

          {!isTotalMode && !comparingBenchmark && periodSummary && (
            <p className={`text-body-sm tabular-nums ${deltaTone(periodSummary.delta)}`}>
              {formatMoney(periodSummary.delta, baseCurrency, true)}
              {periodSummary.pct !== null ? ` (${formatPct(periodSummary.pct)})` : ""}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Selector de periodo"
            className="inline-flex items-center gap-1 rounded-full bg-light-surface-container-low p-1 dark:bg-dark-surface-container-high"
          >
            {PERIODS.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={period === p.id}
                onClick={() => setPeriod(p.id)}
                className={`rounded-full px-3 py-1 font-label text-label-md transition-colors duration-state-change ${
                  period === p.id
                    ? "bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
                    : "text-light-on-surface-variant hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {!isTotalMode && (
            <select
              value={benchmark}
              onChange={(e) => setBenchmark(e.target.value)}
              aria-label="Índice de referencia"
              className="rounded-full border border-light-outline-variant bg-light-surface-container-low px-3.5 py-1.5 font-label text-label-md text-light-on-surface outline-none transition-colors duration-state-change focus:ring-2 focus:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface dark:focus:ring-dark-primary"
            >
              <option value="">Sin comparar</option>
              {(historyQ.data?.benchmarks_available ?? []).map((b) => (
                <option key={b.symbol} value={b.symbol}>
                  vs. {b.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Account Filter Pills */}
      <div
        role="group"
        aria-label="Filtrar por cuenta"
        className="flex flex-wrap items-center gap-2"
      >
        <button
          type="button"
          aria-pressed={showAll}
          onClick={() => setSelectedAccounts([])}
          className={showAll ? "pill-btn-active" : "pill-btn"}
        >
          Total
        </button>
        {brokers.map((brk) => {
          const active = selectedAccounts.includes(brk);
          const color = brokerColor(brk, theme);
          return (
            <button
              key={brk}
              type="button"
              aria-pressed={active}
              onClick={() => toggleAccount(brk)}
              style={active ? { borderColor: color, boxShadow: `inset 0 0 0 1px ${color}` } : undefined}
              className={`inline-flex items-center gap-2 ${
                active
                  ? "rounded-full bg-light-surface-container-lowest px-3.5 py-1.5 font-label text-label-md text-light-on-surface transition-colors duration-state-change dark:bg-dark-surface-container-highest dark:text-dark-on-surface"
                  : "pill-btn"
              }`}
            >
              <BrokerColorDot broker={brk} theme={theme} className="h-2.5 w-2.5" />
              <span>{brokerLabel(brk)}</span>
            </button>
          );
        })}
      </div>

      {/* Chart Area */}
      <div className="h-72 w-full sm:h-80">
        {historyQ.isLoading ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-light-on-surface-variant dark:text-dark-on-surface-variant" />
          </div>
        ) : historyQ.isError ? (
          <div className="flex h-full items-center justify-center px-4 text-center text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            No se pudo cargar la evolución patrimonial.
          </div>
        ) : chartData.length === 0 ? (
          <div className="flex h-full items-center justify-center px-4 text-center text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Aún no hay historial suficiente para mostrar el gráfico.
          </div>
        ) : comparingBenchmark ? (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={chart.grid} vertical={false} />
              <XAxis
                dataKey="fullDate"
                ticks={xAxisConfig.ticks}
                tick={chart.axisFont}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v) =>
                  formatChartAxisDate(
                    String(v ?? ""),
                    xAxisConfig.mode,
                    xAxisConfig.includeYearOnJan,
                  )
                }
                minTickGap={xAxisConfig.mode === "day" ? 52 : 44}
                padding={{ left: 6, right: 6 }}
              />
              <YAxis
                tick={chart.axisFont}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v) => `${Number(v).toFixed(0)}\u202F%`}
                width={48}
              />
              <Tooltip
                content={(props) => (
                  <ChartTooltip
                    active={props.active}
                    label={props.label}
                    payload={props.payload as ReadonlyArray<ChartTooltipEntry> | undefined}
                    formatLabel={formatChartTooltipDate}
                    formatValue={(n) =>
                      `${n >= 0 ? "+" : ""}${n.toFixed(2).replace(".", ",")}\u202F%`
                    }
                    formatName={(key) => (key === "twr_pct" ? "Tu cartera" : benchName)}
                    markerStyleForKey={(key) => (key === "benchmark_pct" ? "dotted" : "solid")}
                  />
                )}
              />
              <Line
                type="monotone"
                dataKey="twr_pct"
                stroke={seriesStroke}
                strokeWidth={2.2}
                dot={false}
                activeDot={{ r: 4.5, fill: seriesStroke, stroke: chart.dotStroke, strokeWidth: 2 }}
              />
              <Line
                type="monotone"
                dataKey="benchmark_pct"
                stroke={chart.benchmarkLine}
                strokeWidth={1.5}
                strokeDasharray="2 3"
                dot={false}
                activeDot={{
                  r: 3.5,
                  fill: chart.benchmarkLine,
                  stroke: chart.dotStroke,
                  strokeWidth: 1.5,
                }}
              />
            </LineChart>
          </ResponsiveContainer>
        ) : showAll ? (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id={`grad-${mode}-${theme}`} x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0%"
                    stopColor={seriesStroke}
                    stopOpacity={chart.isDark ? 0.14 : 0.1}
                  />
                  <stop offset="100%" stopColor={seriesStroke} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke={chart.grid} vertical={false} />
              <XAxis
                dataKey="fullDate"
                ticks={xAxisConfig.ticks}
                tick={chart.axisFont}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v) =>
                  formatChartAxisDate(
                    String(v ?? ""),
                    xAxisConfig.mode,
                    xAxisConfig.includeYearOnJan,
                  )
                }
                minTickGap={xAxisConfig.mode === "day" ? 52 : 44}
                padding={{ left: 6, right: 6 }}
              />
              <YAxis
                tick={chart.axisFont}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v) => `${(Number(v) / 1000).toFixed(1)}k`}
                width={46}
              />
              <Tooltip
                content={(props) => (
                  <ChartTooltip
                    active={props.active}
                    label={props.label}
                    payload={props.payload as ReadonlyArray<ChartTooltipEntry> | undefined}
                    formatLabel={formatChartTooltipDate}
                    formatValue={(n) => formatMoney(n, baseCurrency)}
                    formatName={(key) =>
                      key === "no_invest_total"
                        ? "Si no inviertes"
                        : key === "net_deployed"
                          ? "Invertido"
                          : isTotalMode
                            ? "Patrimonio"
                            : "Valor"
                    }
                    markerStyleForKey={(key) =>
                      key === "no_invest_total" || key === "net_deployed" ? "dashed" : "solid"
                    }
                  />
                )}
              />
              <Area
                type="monotone"
                dataKey="value"
                stroke={seriesStroke}
                strokeWidth={2.2}
                strokeLinecap="round"
                fill={`url(#grad-${mode}-${theme})`}
                activeDot={{ r: 4.5, fill: seriesStroke, stroke: chart.dotStroke, strokeWidth: 2 }}
              />
              {showNoInvestLine && (
                <Line
                  type="monotone"
                  dataKey="no_invest_total"
                  stroke={chart.referenceLine}
                  strokeWidth={1.5}
                  strokeDasharray="5 5"
                  dot={false}
                  connectNulls
                />
              )}
              {showDeployedLine && (
                <Line
                  type="monotone"
                  dataKey="net_deployed"
                  stroke={chart.referenceLine}
                  strokeWidth={1.5}
                  strokeDasharray="5 5"
                  dot={false}
                  connectNulls
                />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={chart.grid} vertical={false} />
              <XAxis
                dataKey="fullDate"
                ticks={xAxisConfig.ticks}
                tick={chart.axisFont}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v) =>
                  formatChartAxisDate(
                    String(v ?? ""),
                    xAxisConfig.mode,
                    xAxisConfig.includeYearOnJan,
                  )
                }
                minTickGap={xAxisConfig.mode === "day" ? 52 : 44}
                padding={{ left: 6, right: 6 }}
              />
              <YAxis
                tick={chart.axisFont}
                tickLine={false}
                axisLine={false}
                width={50}
              />
              <Tooltip
                content={(props) => (
                  <ChartTooltip
                    active={props.active}
                    label={props.label}
                    payload={props.payload as ReadonlyArray<ChartTooltipEntry> | undefined}
                    formatLabel={formatChartTooltipDate}
                    formatValue={(n) => formatMoney(n, baseCurrency)}
                    formatName={(key) => brokerLabel(key)}
                  />
                )}
              />
              {selectedAccounts.map((brk, idx) => {
                const color = brokerColor(brk, theme);
                return (
                  <Line
                    key={brk}
                    type="monotone"
                    dataKey={brk}
                    stroke={color}
                    strokeWidth={2.2}
                    strokeLinecap="round"
                    strokeDasharray={
                      selectedAccounts.length > 1
                        ? chart.brokerLineDash[idx % chart.brokerLineDash.length]
                        : undefined
                    }
                    dot={false}
                    activeDot={{ r: 4.5, fill: color, stroke: chart.dotStroke, strokeWidth: 2 }}
                  />
                );
              })}
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
