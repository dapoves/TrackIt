import { useQuery } from "@tanstack/react-query";
import { DotMatrixIcon } from "../components/DotMatrixIcon";
import { PortfolioEvolutionChart } from "../components/PortfolioEvolutionChart";
import { api } from "../lib/api";
import type { ThemeMode } from "../lib/chartTheme";
import {
  brokerLabel,
  brokerShort,
  deltaTone,
  formatMoney,
  formatPct,
} from "../lib/format";

interface InicioPageProps {
  baseCurrency: string;
  defaultBenchmark: string;
  theme: ThemeMode;
  onSelectBroker?: (broker: string) => void;
}

export function InicioPage({
  baseCurrency,
  defaultBenchmark,
  theme,
  onSelectBroker,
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

  const ov = overviewQ.data;
  const cashByBroker = ov?.cash_by_broker ?? {};
  const cashSources = ov?.cash_sources ?? {};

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
      source: cashSources[item.key] ?? "ledger",
    };
  });
  const totalWealthNum = Number(ov?.total_wealth ?? 0);

  return (
    <div className="flex flex-col gap-6">
      {/* HERO CHART: Total wealth incl. cash + dashed gray "Sin invertir" line */}
      <PortfolioEvolutionChart
        mode="total"
        baseCurrency={baseCurrency}
        theme={theme}
        defaultBenchmark={defaultBenchmark}
        headlineValue={ov?.total_wealth}
        dailyChangeBase={ov?.daily_change_base}
        dailyChangePct={ov?.daily_change_pct}
      />

      {/* 4 KPI Nothing Widget Cards */}
      <section aria-label="Indicadores principales" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <article className="surface-card flex h-full flex-col justify-between gap-4 p-6">
          <header className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface">
              <DotMatrixIcon variant="wealth" />
              <h2 className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Patrimonio Total
              </h2>
            </div>
            <span className="broker-badge">{baseCurrency}</span>
          </header>
          <div className="flex flex-col gap-1">
            <p className="font-headline text-headline-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">
              {formatMoney(ov?.total_wealth, baseCurrency)}
            </p>
            <p className="text-body-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Inv. {formatMoney(ov?.total_market_value, baseCurrency)} · Efect.{" "}
              {formatMoney(ov?.total_cash, baseCurrency)}
            </p>
          </div>
        </article>

        <article className="surface-card flex h-full flex-col justify-between gap-4 p-6">
          <header className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface">
              <DotMatrixIcon variant="trend" />
              <h2 className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Invertido vs. Sin invertir
              </h2>
            </div>
            <span className="broker-badge">TOT</span>
          </header>
          <div className="flex flex-col gap-1">
            <p className={`font-headline text-headline-lg tabular-nums ${deltaTone(ov?.invest_diff_base)}`}>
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
        </article>

        <article className="surface-card flex h-full flex-col justify-between gap-4 p-6">
          <header className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface">
              <DotMatrixIcon variant="daily" />
              <h2 className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Variación Diaria
              </h2>
            </div>
            <span className="broker-badge">HOY</span>
          </header>
          <div className="flex flex-col gap-1">
            <p className={`font-headline text-headline-lg tabular-nums ${deltaTone(ov?.daily_change_base)}`}>
              {formatMoney(ov?.daily_change_base, baseCurrency, true)}
            </p>
            <p className={`text-body-sm tabular-nums ${deltaTone(ov?.daily_change_pct)}`}>
              {formatPct(ov?.daily_change_pct)} respecto al cierre
            </p>
          </div>
        </article>

        <article className="surface-card flex h-full flex-col justify-between gap-4 p-6">
          <header className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface">
              <DotMatrixIcon variant="savings" />
              <h2 className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Ahorro Neto (mes)
              </h2>
            </div>
            <span className="broker-badge">MES</span>
          </header>
          <div className="flex flex-col gap-1">
            <p className={`font-headline text-headline-lg tabular-nums ${deltaTone(savingsQ.data?.net_savings)}`}>
              {formatMoney(savingsQ.data?.net_savings, baseCurrency, true)}
            </p>
            <p className="text-body-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Tasa de ahorro: {formatPct(savingsQ.data?.savings_rate_pct, false)}
            </p>
          </div>
        </article>
      </section>

      {/* 5 Connected Broker Account Cards (Nothing Widget Cards) */}
      <section aria-label="Tus cuentas conectadas" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
            Tus cuentas conectadas
          </h2>
          <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {accountCards.length > 0 ? `${accountCards.length} brókers activos · ` : ""}
            Pulsa para filtrar Cartera
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {accountCards.map((item) => {
            const weight = totalWealthNum > 0 ? (item.total / totalWealthNum) * 100 : 0;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onSelectBroker?.(item.key)}
                className="surface-card-interactive flex h-full flex-col justify-between gap-4 p-5 text-left"
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="rounded-full bg-light-surface-container-low px-2.5 py-0.5 font-mono text-mono-sm text-light-on-surface dark:bg-dark-surface-container-high dark:text-dark-on-surface">
                    {brokerShort(item.key)}
                  </span>
                  <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {formatPct(weight, false)}
                  </span>
                </div>

                <div className="flex flex-col gap-1">
                  <h3 className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                    {brokerLabel(item.key)}
                  </h3>
                  <p className="font-headline text-headline-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
                    {formatMoney(item.total, baseCurrency)}
                  </p>
                </div>

                <div className="flex w-full items-center justify-between gap-2 pt-1">
                  <span className="text-body-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {formatMoney(item.cash, baseCurrency)}
                  </span>
                  <span className="broker-badge">
                    {item.source === "snapshot" ? "oficial" : "calc."}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
