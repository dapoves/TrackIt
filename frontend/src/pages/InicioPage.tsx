import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, CalendarClock, Plus } from "lucide-react";
import { BrokerBanner } from "../components/BrokerBrand";
import { DotMatrixIcon } from "../components/DotMatrixIcon";
import { PortfolioEvolutionChart } from "../components/PortfolioEvolutionChart";
import { api } from "../lib/api";
import type { ThemeMode } from "../lib/chartTheme";
import {
  brokerLabel,
  deltaTone,
  formatMoney,
  formatPct,
} from "../lib/format";

interface InicioPageProps {
  baseCurrency: string;
  defaultBenchmark: string;
  theme: ThemeMode;
  onSelectBroker?: (broker: string) => void;
  onNavigateSavings?: () => void;
  onNavigateConnections?: () => void;
  onOpenImport?: () => void;
}

function formatSavingsCardTitle(selectedMonth?: string): string {
  if (!selectedMonth || selectedMonth === "all") return "Ahorro del mes";
  const [y, m] = selectedMonth.split("-");
  if (!y || !m) return "Ahorro del mes";
  const d = new Date(Number(y), Number(m) - 1, 1);
  if (Number.isNaN(d.getTime())) return "Ahorro del mes";
  const monthName = new Intl.DateTimeFormat("es-ES", { month: "long" }).format(d);
  return `Ahorro · ${monthName.charAt(0).toUpperCase() + monthName.slice(1)}`;
}

export function InicioPage({
  baseCurrency,
  defaultBenchmark,
  theme,
  onSelectBroker,
  onNavigateSavings,
  onNavigateConnections,
  onOpenImport,
}: InicioPageProps) {
  const overviewQ = useQuery({
    queryKey: ["overview", baseCurrency],
    queryFn: () => api.getOverview(baseCurrency),
  });
  const divQ = useQuery({
    queryKey: ["diversification", baseCurrency],
    queryFn: () => api.getDiversification(baseCurrency),
  });
  const savingsQ = useQuery({
    queryKey: ["savings-summary-latest"],
    queryFn: () => api.getSavingsSummary(),
  });
  const connectionsQ = useQuery({
    queryKey: ["connections"],
    queryFn: api.getConnections,
    staleTime: 60_000,
  });
  const dueConnections = (connectionsQ.data?.connections ?? []).filter(
    (c) => c.freshness_status === "due",
  );

  const ov = overviewQ.data;
  const cashByBroker = ov?.cash_by_broker ?? {};

  // Unified account list combining invested value + cash balance
  const accountCards = (divQ.data?.by_broker ?? []).map((item) => {
    const invested = Number(item.value);
    const cash = Number(cashByBroker[item.key] ?? 0);
    const total = invested + cash;
    return {
      key: item.key,
      invested,
      cash,
      total,
    };
  });
  const totalWealthNum = Number(ov?.total_wealth ?? 0);
  const investedSharePct =
    totalWealthNum > 0 ? (Number(ov?.total_market_value ?? 0) / totalWealthNum) * 100 : 0;
  const cashSharePct =
    totalWealthNum > 0 ? (Number(ov?.total_cash ?? 0) / totalWealthNum) * 100 : 0;

  if (overviewQ.isError) {
    return (
      <section className="surface-card flex flex-col items-center justify-center gap-4 p-8 text-center">
        <div className="flex flex-col gap-1">
          <p className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
            No se pudieron cargar los datos de inicio.
          </p>
          <p className="max-w-md text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {overviewQ.error instanceof Error
              ? overviewQ.error.message
              : "Comprueba que el servidor local esté activo."}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            void overviewQ.refetch();
            void divQ.refetch();
            void savingsQ.refetch();
          }}
          className="primary-btn"
        >
          Reintentar
        </button>
      </section>
    );
  }

  if (
    !overviewQ.isLoading &&
    !divQ.isLoading &&
    accountCards.length === 0 &&
    totalWealthNum === 0
  ) {
    return (
      <section className="surface-card flex flex-col items-center justify-center gap-4 px-6 py-12 text-center">
        <div className="flex flex-col gap-2">
          <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
            Bienvenido a TrackIt
          </h1>
          <p className="mx-auto max-w-md text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Importa un extracto de tu bróker o banco para ver tu patrimonio, tus inversiones y tu
            ahorro mensual en un solo lugar.
          </p>
        </div>
        <button type="button" onClick={() => onOpenImport?.()} className="primary-btn mt-2">
          <Plus className="h-4 w-4" />
          <span>Importar primer extracto</span>
        </button>
      </section>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {dueConnections.length > 0 && (
        <section className="surface-card flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-body-sm">
          <div className="flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface">
            <CalendarClock className="h-4 w-4 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
            <span>
              {dueConnections.length === 1
                ? `Toca actualizar ${brokerLabel(dueConnections[0].broker)}.`
                : `Toca actualizar ${dueConnections.length} plataformas (${dueConnections
                    .map((c) => brokerLabel(c.broker))
                    .join(", ")}).`}
            </span>
          </div>
          <button
            type="button"
            onClick={() => (onNavigateConnections ? onNavigateConnections() : onOpenImport?.())}
            className="pill-btn px-3 py-1"
          >
            Revisar
          </button>
        </section>
      )}
      {(ov?.data_warnings ?? []).length > 0 && (
        <section
          role="alert"
          className="surface-card flex flex-col gap-2 border border-light-outline-variant p-4 dark:border-dark-outline-variant"
        >
          <div className="flex items-center gap-2 text-body-sm font-medium text-light-on-surface dark:text-dark-on-surface">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              Avisos de integridad de datos ({(ov?.data_warnings ?? []).length})
            </span>
          </div>
          <ul className="list-disc space-y-1 pl-6 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {(ov?.data_warnings ?? []).slice(0, 5).map((w, idx) => (
              <li key={`${w.code}-${idx}`}>{w.message}</li>
            ))}
          </ul>
        </section>
      )}
      {/* HERO CHART: Total wealth incl. cash + dashed gray "Si no hubieras invertido" line */}
      <PortfolioEvolutionChart
        mode="total"
        baseCurrency={baseCurrency}
        theme={theme}
        defaultBenchmark={defaultBenchmark}
        headlineValue={ov?.total_wealth}
        dailyChangeBase={ov?.daily_change_base}
        dailyChangePct={ov?.daily_change_pct}
      />

      {/* 4 KPI Nothing Widget Cards (non-duplicated metrics) */}
      <section
        aria-label="Indicadores principales"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <article className="surface-card flex h-full flex-col justify-between gap-4 p-6">
          <header className="flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface">
            <DotMatrixIcon variant="wealth" />
            <h2 className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              En inversiones
            </h2>
          </header>
          {overviewQ.isLoading ? (
            <div className="flex flex-col gap-2">
              <div className="h-8 w-32 animate-pulse rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-high" />
              <div className="h-4 w-28 animate-pulse rounded bg-light-surface-container-low dark:bg-dark-surface-container-high" />
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              <p className="font-headline text-headline-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">
                {formatMoney(ov?.total_market_value, baseCurrency)}
              </p>
              <p className="text-body-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {totalWealthNum > 0
                  ? `${formatPct(investedSharePct, false)} del patrimonio`
                  : "Valor actual de tus activos"}
              </p>
            </div>
          )}
        </article>

        <article className="surface-card flex h-full flex-col justify-between gap-4 p-6">
          <header className="flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface">
            <DotMatrixIcon variant="interest" />
            <h2 className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Efectivo disponible
            </h2>
          </header>
          {overviewQ.isLoading ? (
            <div className="flex flex-col gap-2">
              <div className="h-8 w-32 animate-pulse rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-high" />
              <div className="h-4 w-28 animate-pulse rounded bg-light-surface-container-low dark:bg-dark-surface-container-high" />
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              <p className="font-headline text-headline-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">
                {formatMoney(ov?.total_cash, baseCurrency)}
              </p>
              <p className="text-body-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {totalWealthNum > 0
                  ? `${formatPct(cashSharePct, false)} del patrimonio`
                  : "Liquidez en tus cuentas"}
              </p>
            </div>
          )}
        </article>

        <article className="surface-card flex h-full flex-col justify-between gap-4 p-6">
          <header className="flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface">
            <DotMatrixIcon variant="trend" />
            <h2 className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Ganancia por invertir
            </h2>
          </header>
          {overviewQ.isLoading ? (
            <div className="flex flex-col gap-2">
              <div className="h-8 w-32 animate-pulse rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-high" />
              <div className="h-4 w-36 animate-pulse rounded bg-light-surface-container-low dark:bg-dark-surface-container-high" />
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              <p
                className={`font-headline text-headline-lg tabular-nums ${deltaTone(ov?.invest_diff_base)}`}
              >
                {formatMoney(ov?.invest_diff_base, baseCurrency, true)}
              </p>
              <p className="text-balance text-body-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Aportado {formatMoney(ov?.money_invested_net, baseCurrency)} (
                <span className={deltaTone(ov?.invest_diff_pct)}>
                  {formatPct(ov?.invest_diff_pct)}
                </span>
                )
              </p>
            </div>
          )}
        </article>

        <button
          type="button"
          onClick={() => onNavigateSavings?.()}
          className="group surface-card-interactive flex h-full flex-col justify-between gap-4 p-6 text-left"
        >
          <header className="flex w-full items-center justify-between gap-2 text-light-on-surface dark:text-dark-on-surface">
            <div className="flex items-center gap-2">
              <DotMatrixIcon variant="savings" />
              <h2 className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {formatSavingsCardTitle(savingsQ.data?.selected_month)}
              </h2>
            </div>
            <ArrowRight className="h-4 w-4 text-light-on-surface-variant opacity-50 transition-transform duration-state-change group-hover:translate-x-0.5 group-hover:opacity-100 dark:text-dark-on-surface-variant" />
          </header>
          {savingsQ.isLoading ? (
            <div className="flex flex-col gap-2">
              <div className="h-8 w-32 animate-pulse rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-high" />
              <div className="h-4 w-28 animate-pulse rounded bg-light-surface-container-low dark:bg-dark-surface-container-high" />
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              <p
                className={`font-headline text-headline-lg tabular-nums ${deltaTone(savingsQ.data?.net_savings)}`}
              >
                {formatMoney(savingsQ.data?.net_savings, baseCurrency, true)}
              </p>
              <p className="text-body-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {savingsQ.data && savingsQ.data.transaction_count === 0
                  ? "Sin movimientos este mes"
                  : `Tasa de ahorro: ${formatPct(savingsQ.data?.savings_rate_pct, false)}`}
              </p>
            </div>
          )}
        </button>
      </section>

      {/* Connected Account Cards */}
      {(divQ.isLoading || accountCards.length > 0) && (
        <section aria-label="Tus cuentas" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
              Tus cuentas
            </h2>
            {!divQ.isLoading && (
              <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {accountCards.length === 1
                  ? "1 cuenta conectada"
                  : `${accountCards.length} cuentas conectadas`}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {accountCards.map((item) => {
              const weight = totalWealthNum > 0 ? (item.total / totalWealthNum) * 100 : 0;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onSelectBroker?.(item.key)}
                  className="group surface-card-interactive flex h-full flex-col overflow-hidden text-left"
                >
                  <BrokerBanner
                    broker={item.key}
                    fit="cover"
                    heightClass="aspect-[320/96]"
                    overlay={
                      <span className="inline-flex items-center rounded-full bg-black/55 px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-white backdrop-blur-sm">
                        {formatPct(weight, false)}
                      </span>
                    }
                  />

                  <div className="flex flex-1 flex-col justify-between gap-3 p-4">
                    <p className="font-headline text-headline-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
                      {formatMoney(item.total, baseCurrency)}
                    </p>

                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="truncate text-body-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {item.cash > 0
                          ? `Efectivo: ${formatMoney(item.cash, baseCurrency)}`
                          : "Sin efectivo"}
                      </span>
                      <ArrowRight className="h-4 w-4 shrink-0 text-light-on-surface-variant opacity-50 transition-transform duration-state-change group-hover:translate-x-0.5 group-hover:opacity-100 dark:text-dark-on-surface-variant" />
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
