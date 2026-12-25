import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChartTooltip, type ChartTooltipEntry } from "../components/ChartTooltip";
import { DotMatrixIcon } from "../components/DotMatrixIcon";
import { api } from "../lib/api";
import { getChartTheme, type ThemeMode } from "../lib/chartTheme";
import {
  brokerLabel,
  brokerShort,
  deltaTone,
  formatChartAxisDate,
  formatMoney,
  formatMonthLabel,
  formatPct,
  formatShortDate,
} from "../lib/format";

interface AhorroPageProps {
  baseCurrency: string;
  theme: ThemeMode;
}

function getLastCalendarMonth(): string {
  const now = new Date();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}`;
}

export function AhorroPage({ baseCurrency, theme }: AhorroPageProps) {
  const qc = useQueryClient();
  const lastCalendarMonth = useMemo(() => getLastCalendarMonth(), []);
  const [month, setMonth] = useState<string>("last_month");
  const [category, setCategory] = useState<string>("");
  const [search, setSearch] = useState<string>("");
  const [includeTransfers, setIncludeTransfers] = useState(false);

  const effectiveMonth = month === "last_month" ? lastCalendarMonth : month;

  const chart = getChartTheme(theme);

  const summaryQ = useQuery({
    queryKey: ["savings-summary", effectiveMonth, includeTransfers],
    queryFn: () => api.getSavingsSummary(effectiveMonth, includeTransfers),
  });

  const txQ = useQuery({
    queryKey: ["savings-tx", effectiveMonth, category, search, includeTransfers],
    queryFn: () =>
      api.getSavingsTransactions({
        month: effectiveMonth,
        category: category || undefined,
        search: search || undefined,
        includeTransfers,
      }),
  });

  const ruleMutation = useMutation({
    mutationFn: ({ merchant, cat }: { merchant: string; cat: string }) =>
      api.saveMerchantRule(merchant, cat),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["savings-summary"] });
      void qc.invalidateQueries({ queryKey: ["savings-tx"] });
    },
  });

  const sum = summaryQ.data;
  const rawMonthly = sum?.monthly_evolution ?? [];
  const spansMultipleYears =
    rawMonthly.length >= 2 &&
    rawMonthly[0].month.slice(0, 4) !== rawMonthly[rawMonthly.length - 1].month.slice(0, 4);
  const evoData = rawMonthly.map((m) => ({
    fullMonth: m.month,
    Ingresos: Number(m.income),
    Gastos: Number(m.expenses),
  }));
  const catData = (sum?.by_category ?? []).slice(0, 6).map((c) => ({
    category: c.category,
    amount: Number(c.amount),
    share: Number(c.share_pct),
  }));

  if (summaryQ.isError || txQ.isError) {
    return (
      <section className="surface-card flex flex-col items-center justify-center gap-4 p-8 text-center">
        <p className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
          No se pudieron cargar los datos de ahorro.
        </p>
        <p className="max-w-md text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Comprueba tu conexión e inténtalo de nuevo.
        </p>
        <button
          type="button"
          onClick={() => {
            void summaryQ.refetch();
            void txQ.refetch();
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
        <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
          Ahorro
        </h1>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            aria-label="Seleccionar mes"
            className="control-pill"
          >
            <option value="last_month">Último mes</option>
            <option value="all">Todo el periodo</option>
            {(sum?.available_months ?? []).length > 0 && (
              <optgroup label="Por mes">
                {(sum?.available_months ?? []).map((m) => (
                  <option key={m} value={m}>
                    {formatMonthLabel(m)}
                  </option>
                ))}
              </optgroup>
            )}
          </select>

          <label className="control-pill inline-flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={includeTransfers}
              onChange={(e) => setIncludeTransfers(e.target.checked)}
              className="rounded-sm border-light-outline bg-light-surface text-light-primary focus:ring-light-primary dark:border-dark-outline dark:bg-dark-surface dark:text-dark-primary dark:focus:ring-dark-primary"
            />
            <span>Incluir traspasos</span>
          </label>
        </div>
      </div>

      {/* 4 KPI Cards */}
      <section
        aria-label="Resumen mensual"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <article className="surface-card flex h-full flex-col justify-between gap-4 p-6">
          <header className="flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface">
            <DotMatrixIcon variant="income" />
            <h2 className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Ingresos
            </h2>
          </header>
          {summaryQ.isLoading ? (
            <div className="h-8 w-28 animate-pulse rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-high" />
          ) : (
            <p className="font-headline text-headline-lg tabular-nums text-light-gain dark:text-dark-gain">
              {formatMoney(sum?.income, baseCurrency)}
            </p>
          )}
        </article>

        <article className="surface-card flex h-full flex-col justify-between gap-4 p-6">
          <header className="flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface">
            <DotMatrixIcon variant="expense" />
            <h2 className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Gastos
            </h2>
          </header>
          {summaryQ.isLoading ? (
            <div className="h-8 w-28 animate-pulse rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-high" />
          ) : (
            <p className="font-headline text-headline-lg tabular-nums text-light-loss dark:text-dark-loss">
              {formatMoney(sum?.expenses, baseCurrency)}
            </p>
          )}
        </article>

        <article className="surface-card flex h-full flex-col justify-between gap-4 p-6">
          <header className="flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface">
            <DotMatrixIcon variant="savings" />
            <h2 className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Ahorro neto
            </h2>
          </header>
          {summaryQ.isLoading ? (
            <div className="h-8 w-28 animate-pulse rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-high" />
          ) : (
            <p className={`font-headline text-headline-lg tabular-nums ${deltaTone(sum?.net_savings)}`}>
              {formatMoney(sum?.net_savings, baseCurrency, true)}
            </p>
          )}
        </article>

        <article className="surface-card flex h-full flex-col justify-between gap-4 p-6">
          <header className="flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface">
            <DotMatrixIcon variant="rate" />
            <h2 className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Tasa de ahorro
            </h2>
          </header>
          {summaryQ.isLoading ? (
            <div className="h-8 w-24 animate-pulse rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-high" />
          ) : (
            <p className="font-headline text-headline-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">
              {formatPct(sum?.savings_rate_pct, false)}
            </p>
          )}
        </article>
      </section>

      {/* 2 Charts Side-by-Side */}
      <section aria-label="Gráficas de balance" className="grid gap-4 lg:grid-cols-12">
        {/* Monthly Income vs Expenses */}
        <article className="surface-card flex flex-col justify-between gap-5 p-6 lg:col-span-7">
          <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Evolución mensual
          </h2>

          <div className="h-60 w-full">
            {evoData.length === 0 && !summaryQ.isLoading ? (
              <div className="flex h-full items-center justify-center text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Sin movimientos en este periodo.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={evoData}>
                  <CartesianGrid stroke={chart.grid} vertical={false} />
                  <XAxis
                    dataKey="fullMonth"
                    tick={chart.axisFont}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) =>
                      formatChartAxisDate(`${String(v ?? "")}-01`, "month", spansMultipleYears)
                    }
                  />
                  <YAxis
                    tick={chart.axisFont}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) => {
                      const n = Number(v);
                      return Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
                    }}
                    width={46}
                  />
                  <Tooltip
                    content={(props) => (
                      <ChartTooltip
                        active={props.active}
                        label={props.label}
                        payload={props.payload as ReadonlyArray<ChartTooltipEntry> | undefined}
                        formatLabel={formatMonthLabel}
                        formatValue={(value) => formatMoney(value, baseCurrency)}
                        markerStyleForKey={() => "dot"}
                      />
                    )}
                  />
                  <Bar dataKey="Ingresos" fill={chart.gain} radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Gastos" fill={chart.loss} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </article>

        {/* Expenses by Category */}
        <article className="surface-card flex flex-col justify-between gap-5 p-6 lg:col-span-5">
          <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Gastos por categoría
          </h2>

          <div className="flex flex-col gap-3.5">
            {catData.map((item, idx) => (
              <div key={item.category} className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2 text-body-sm">
                  <span className="truncate text-light-on-surface dark:text-dark-on-surface">
                    {item.category}
                  </span>
                  <span className="shrink-0 tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {formatMoney(item.amount, baseCurrency)} · {formatPct(item.share, false)}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-light-surface-container-low dark:bg-dark-surface-container-high">
                  <div
                    className="h-full rounded-full transition-all duration-surface-enter"
                    style={{
                      width: `${Math.min(100, Math.max(0, item.share))}%`,
                      backgroundColor: chart.grayscaleRamp[idx % chart.grayscaleRamp.length],
                    }}
                  />
                </div>
              </div>
            ))}
            {catData.length === 0 && !summaryQ.isLoading && (
              <p className="py-6 text-center text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Sin gastos en este periodo.
              </p>
            )}
          </div>
        </article>
      </section>

      {/* Filterable Movements List with Inline Category Selector */}
      <section aria-label="Listado de movimientos" className="surface-card overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-light-outline-variant p-5 dark:border-dark-outline-variant sm:flex-row sm:items-center sm:justify-between">
          <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Movimientos
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:flex-none">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar comercio..."
                aria-label="Buscar comercio"
                className="control-pill-elevated w-full !pl-10 placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant sm:w-52"
              />
            </div>

            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              aria-label="Filtrar por categoría"
              className="control-pill-elevated"
            >
              <option value="">Todas las categorías</option>
              {(sum?.categories_catalog ?? []).map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
          {(txQ.data?.items ?? []).slice(0, 60).map((tx) => (
            <div
              key={tx.id}
              className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 transition-colors duration-state-change hover:bg-light-surface-container-low/70 dark:hover:bg-dark-surface-container-high/50 sm:flex-nowrap"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span className="hidden w-24 shrink-0 font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant sm:inline-block">
                  {formatShortDate(tx.date)}
                </span>
                <span className="broker-badge shrink-0" title={brokerLabel(tx.broker)}>
                  {brokerShort(tx.broker)}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-body-md text-light-on-surface dark:text-dark-on-surface">
                    {tx.merchant}
                  </p>
                  <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant sm:hidden">
                    {formatShortDate(tx.date)}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-4">
                <select
                  value={tx.category}
                  onChange={(e) =>
                    ruleMutation.mutate({ merchant: tx.merchant, cat: e.target.value })
                  }
                  aria-label={`Categoría de ${tx.merchant}`}
                  className="control-pill-elevated py-1 text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  {(txQ.data?.categories ?? []).map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>

                <p
                  className={`w-28 text-right text-body-md tabular-nums ${
                    tx.direction === "in"
                      ? "text-light-gain dark:text-dark-gain"
                      : "text-light-loss dark:text-dark-loss"
                  }`}
                >
                  {tx.direction === "in" ? "+" : "-"}
                  {formatMoney(tx.amount, tx.currency)}
                </p>
              </div>
            </div>
          ))}
          {(txQ.data?.items ?? []).length === 0 && !txQ.isLoading && (
            <p className="px-5 py-10 text-center text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              No hay movimientos para estos filtros.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
