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
import { api } from "../lib/api";
import { getChartTheme, type ThemeMode } from "../lib/chartTheme";
import {
  brokerColor,
  brokerLabel,
  deltaBadgeTone,
  deltaTone,
  formatMoney,
  formatPct,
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

  const chart = getChartTheme(theme);

  const historyQ = useQuery({
    queryKey: ["history", period, baseCurrency, benchmark || "none"],
    queryFn: () => api.getHistory(period, baseCurrency, benchmark || null),
  });

  const brokers = historyQ.data?.brokers ?? [];
  const showAll = selectedAccounts.length === 0;
  const comparingBenchmark = Boolean(benchmark);
  const hasInvestments = Boolean(historyQ.data?.has_investments);
  const isTotalMode = mode === "total";

  const chartData = useMemo(() => {
    const pts = historyQ.data?.series ?? [];
    return pts.map((pt) => {
      const row: Record<string, string | number | null> = {
        date: pt.date.slice(5),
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

  const computedValue = showAll
    ? headlineValue !== undefined
      ? Number(headlineValue)
      : Number(isTotalMode ? lastPt?.total ?? 0 : lastPt?.invested ?? 0)
    : selectedAccounts.reduce((acc, b) => {
        const src = isTotalMode ? lastPt?.by_broker : lastPt?.invested_by_broker;
        return acc + Number(src?.[b] ?? 0);
      }, 0);

  // Determine period sign so the hero line uses green when >= 0 and red when < 0
  const periodPositive = useMemo(() => {
    if (!lastPt) return true;
    if (comparingBenchmark) return Number(lastPt.twr_pct) >= 0;
    if (isTotalMode && lastPt.no_invest_total !== null) {
      return Number(lastPt.total) - Number(lastPt.no_invest_total) >= 0;
    }
    if (firstPt) {
      const startVal = Number(isTotalMode ? firstPt.total : firstPt.invested);
      const endVal = Number(isTotalMode ? lastPt.total : lastPt.invested);
      return endVal - startVal >= 0;
    }
    return true;
  }, [firstPt, lastPt, comparingBenchmark, isTotalMode]);

  const seriesStroke = periodPositive ? chart.gain : chart.loss;
  const periodLabel = PERIODS.find((p) => p.id === period)?.label ?? period;
  const benchName =
    historyQ.data?.benchmarks_available.find((b) => b.symbol === benchmark)?.name ?? benchmark;
  const showNoInvestLine = isTotalMode && showAll && !comparingBenchmark && hasInvestments;

  const vsNoInvestDiff =
    lastPt && lastPt.no_invest_total !== null
      ? Number(lastPt.total) - Number(lastPt.no_invest_total)
      : null;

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
                : "Selección por cuenta")}
          </p>

          {showHeadline && (
            <div className="flex flex-wrap items-baseline gap-3">
              <h1 className="font-display text-display-lg-mobile tabular-nums text-light-on-surface dark:text-dark-on-surface sm:text-display-lg">
                {historyQ.isLoading && headlineValue === undefined
                  ? "—"
                  : formatMoney(computedValue, baseCurrency)}
              </h1>
              {showAll && dailyChangeBase !== undefined && dailyChangePct !== undefined && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1 font-label text-label-md tabular-nums ${deltaBadgeTone(dailyChangeBase)}`}
                >
                  {Number(dailyChangeBase) >= 0 ? (
                    <TrendingUp className="h-3.5 w-3.5" />
                  ) : (
                    <TrendingDown className="h-3.5 w-3.5" />
                  )}
                  {formatPct(dailyChangePct)} hoy
                </span>
              )}
            </div>
          )}

          {comparingBenchmark && lastPt && (
            <p className="text-body-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Comparativa TWR ({periodLabel}):{" "}
              <span className={deltaTone(lastPt.twr_pct)}>
                TrackIt {formatPct(lastPt.twr_pct)}
              </span>{" "}
              vs.{" "}
              <span className="text-light-on-surface dark:text-dark-on-surface">
                {benchName} {formatPct(lastPt.benchmark_pct)}
              </span>
            </p>
          )}

          {!comparingBenchmark && showNoInvestLine && vsNoInvestDiff !== null && (
            <p className="text-body-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Diferencia frente a sin invertir:{" "}
              <span className={deltaTone(vsNoInvestDiff)}>
                {formatMoney(vsNoInvestDiff, baseCurrency, true)}
              </span>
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
        </div>
      </div>

      {/* Account Filter Pills + Inline Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3">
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
            return (
              <button
                key={brk}
                type="button"
                aria-pressed={active}
                onClick={() => toggleAccount(brk)}
                className={active ? "pill-btn-active" : "pill-btn"}
              >
                {brokerLabel(brk)}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {showAll && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-0.5 w-3"
                style={{ backgroundColor: seriesStroke }}
              />
              {isTotalMode ? "Patrimonio" : "Invertido"}
            </span>
          )}
          {showNoInvestLine && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-0 w-3 border-t border-dashed"
                style={{ borderColor: chart.referenceLine }}
              />
              Sin invertir
            </span>
          )}
          {comparingBenchmark && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-0 w-3 border-t border-dotted"
                style={{ borderColor: chart.benchmarkLine }}
              />
              {benchName}
            </span>
          )}
        </div>
      </div>

      {/* Chart Area */}
      <div className="h-72 w-full sm:h-80">
        {historyQ.isLoading ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-light-on-surface-variant dark:text-dark-on-surface-variant" />
          </div>
        ) : comparingBenchmark ? (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={chart.grid} vertical={false} />
              <XAxis
                dataKey="date"
                tick={chart.axisFont}
                tickLine={false}
                axisLine={false}
                minTickGap={28}
              />
              <YAxis
                tick={chart.axisFont}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v) => `${Number(v).toFixed(0)}\u202F%`}
                width={48}
              />
              <Tooltip
                formatter={(value, name) => {
                  const n = Number(value ?? 0);
                  return [
                    `${n >= 0 ? "+" : ""}${n.toFixed(2).replace(".", ",")}\u202F%`,
                    name === "twr_pct" ? "TrackIt (TWR)" : benchName,
                  ];
                }}
                contentStyle={chart.tooltipStyle}
                itemStyle={chart.tooltipItemStyle}
                labelStyle={chart.tooltipLabelStyle}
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
                dataKey="date"
                tick={chart.axisFont}
                tickLine={false}
                axisLine={false}
                minTickGap={28}
              />
              <YAxis
                tick={chart.axisFont}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v) => `${(Number(v) / 1000).toFixed(1)}k`}
                width={46}
              />
              <Tooltip
                formatter={(value, name) => [
                  formatMoney(Number(value ?? 0), baseCurrency),
                  name === "no_invest_total"
                    ? "Sin invertir"
                    : isTotalMode
                      ? "Patrimonio total"
                      : "Invertido",
                ]}
                contentStyle={chart.tooltipStyle}
                itemStyle={chart.tooltipItemStyle}
                labelStyle={chart.tooltipLabelStyle}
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
            </ComposedChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={chart.grid} vertical={false} />
              <XAxis
                dataKey="date"
                tick={chart.axisFont}
                tickLine={false}
                axisLine={false}
                minTickGap={28}
              />
              <YAxis
                tick={chart.axisFont}
                tickLine={false}
                axisLine={false}
                width={50}
              />
              <Tooltip
                formatter={(value, name) => [
                  formatMoney(Number(value ?? 0), baseCurrency),
                  brokerLabel(String(name ?? "")),
                ]}
                contentStyle={chart.tooltipStyle}
                itemStyle={chart.tooltipItemStyle}
                labelStyle={chart.tooltipLabelStyle}
              />
              {selectedAccounts.map((brk, idx) => (
                <Line
                  key={brk}
                  type="monotone"
                  dataKey={brk}
                  stroke={brokerColor(brk, theme)}
                  strokeWidth={idx === 0 ? 2.2 : 1.7}
                  strokeDasharray={chart.brokerLineDash[idx % chart.brokerLineDash.length]}
                  dot={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
