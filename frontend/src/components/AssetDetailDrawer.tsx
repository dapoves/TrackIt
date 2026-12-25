import { useQuery } from "@tanstack/react-query";
import { Loader2, X } from "lucide-react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartTooltip, type ChartTooltipEntry } from "./ChartTooltip";
import { api } from "../lib/api";
import { getChartTheme, type ThemeMode } from "../lib/chartTheme";
import {
  assetClassSingleLabel,
  brokerLabel,
  brokerShort,
  deltaTone,
  formatChartTooltipDate,
  formatMoney,
  formatNumber,
  formatPct,
  formatShortDate,
  txTypeLabel,
} from "../lib/format";

interface AssetDetailDrawerProps {
  assetId: string | null;
  baseCurrency: string;
  theme: ThemeMode;
  onClose: () => void;
}

export function AssetDetailDrawer({
  assetId,
  baseCurrency,
  theme,
  onClose,
}: AssetDetailDrawerProps) {
  const chart = getChartTheme(theme);

  const query = useQuery({
    queryKey: ["position-detail", assetId, baseCurrency],
    queryFn: () => api.getPositionDetail(assetId!, baseCurrency),
    enabled: Boolean(assetId),
  });

  if (!assetId) return null;

  const data = query.data;
  const chartData = (data?.price_history ?? []).map((pt) => ({
    fullDate: pt.date,
    close: Number(pt.close),
  }));

  const pnlPositive = Number(data?.summary?.unrealized_pnl_fifo_base ?? 0) >= 0;
  const stroke = pnlPositive ? chart.gain : chart.loss;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60">
      <div className="flex h-full w-full max-w-xl flex-col overflow-y-auto border-l border-light-outline-variant bg-light-surface-container-lowest p-6 dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                {data?.name || data?.ticker || data?.isin || "Detalle del activo"}
              </h2>
              {data?.asset_class && (
                <span className="broker-badge">{assetClassSingleLabel(data.asset_class)}</span>
              )}
            </div>
            <p className="mt-1 font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {[data?.ticker, data?.isin].filter(Boolean).join(" · ") || "—"}
            </p>
          </div>
          <button
            type="button"
            aria-label="Cerrar detalle"
            onClick={onClose}
            className="rounded-full p-1.5 text-light-on-surface-variant transition-colors duration-state-change hover:bg-light-surface-container-low hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-dark-on-surface"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {query.isLoading && (
          <div className="flex flex-1 items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-light-on-surface-variant dark:text-dark-on-surface-variant" />
          </div>
        )}

        {query.isError && (
          <div className="flex flex-1 items-center justify-center text-center text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            No se pudo cargar el detalle de este activo.
          </div>
        )}

        {data?.summary && (
          <div className="space-y-6">
            {/* Value & Quick Stats */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="rounded-2xl bg-light-surface-container-low p-4 dark:bg-dark-surface-container">
                <p className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Valor
                </p>
                <p className="mt-1.5 font-headline text-title-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">
                  {formatMoney(data.summary.market_value_base, baseCurrency)}
                </p>
              </div>
              <div className="rounded-2xl bg-light-surface-container-low p-4 dark:bg-dark-surface-container">
                <p className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Rentabilidad
                </p>
                <p
                  className={`mt-1.5 font-headline text-title-lg tabular-nums ${deltaTone(data.summary.unrealized_pnl_fifo_base)}`}
                >
                  {formatPct(data.summary.unrealized_pnl_pct)}
                </p>
              </div>
              <div className="col-span-2 rounded-2xl bg-light-surface-container-low p-4 dark:bg-dark-surface-container sm:col-span-1">
                <p className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Hoy
                </p>
                <p
                  className={`mt-1.5 font-headline text-title-lg tabular-nums ${deltaTone(data.summary.daily_change_base)}`}
                >
                  {formatPct(data.summary.daily_change_pct)}
                </p>
              </div>
            </div>

            {/* Price Chart */}
            {chartData.length > 2 && (
              <div className="rounded-2xl bg-light-surface-container-low p-4 dark:bg-dark-surface-container">
                <p className="mb-3 font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Precio ({data.summary.price_currency})
                </p>
                <div className="h-44 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartData}>
                      <defs>
                        <linearGradient id={`assetGrad-${theme}`} x1="0" y1="0" x2="0" y2="1">
                          <stop
                            offset="0%"
                            stopColor={stroke}
                            stopOpacity={chart.isDark ? 0.14 : 0.1}
                          />
                          <stop offset="100%" stopColor={stroke} stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <XAxis dataKey="fullDate" hide />
                      <YAxis domain={["auto", "auto"]} hide />
                      <Tooltip
                        content={(props) => (
                          <ChartTooltip
                            active={props.active}
                            label={props.label}
                            payload={props.payload as ReadonlyArray<ChartTooltipEntry> | undefined}
                            formatLabel={formatChartTooltipDate}
                            formatValue={(n) => formatMoney(n, data.summary!.price_currency)}
                            formatName={() => "Precio"}
                          />
                        )}
                      />
                      <Area
                        type="monotone"
                        dataKey="close"
                        stroke={stroke}
                        strokeWidth={2}
                        fill={`url(#assetGrad-${theme})`}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {/* Breakdown */}
            <div className="grid grid-cols-2 gap-3 text-body-sm">
              <div className="rounded-2xl bg-light-surface-container-low p-3.5 dark:bg-dark-surface-container">
                <p className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Cantidad
                </p>
                <p className="mt-1 font-mono text-mono-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
                  {formatNumber(data.summary.quantity, 6)}
                </p>
              </div>
              <div className="rounded-2xl bg-light-surface-container-low p-3.5 dark:bg-dark-surface-container">
                <p className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Coste medio
                </p>
                <p className="mt-1 font-mono text-mono-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
                  {formatMoney(data.summary.avg_cost_fifo_base, baseCurrency)}
                </p>
              </div>
              <div className="rounded-2xl bg-light-surface-container-low p-3.5 dark:bg-dark-surface-container">
                <p className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Por precio
                </p>
                <p
                  className={`mt-1 font-mono text-mono-md tabular-nums ${deltaTone(data.summary.asset_return_base)}`}
                >
                  {formatMoney(data.summary.asset_return_base, baseCurrency, true)}
                </p>
              </div>
              <div className="rounded-2xl bg-light-surface-container-low p-3.5 dark:bg-dark-surface-container">
                <p className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Efecto divisa
                </p>
                <p
                  className={`mt-1 font-mono text-mono-md tabular-nums ${deltaTone(data.summary.fx_impact_base)}`}
                >
                  {formatMoney(data.summary.fx_impact_base, baseCurrency, true)}
                </p>
              </div>
            </div>

            {/* Brokers */}
            <div>
              <h3 className="mb-2.5 font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Por bróker
              </h3>
              <div className="flex flex-wrap gap-2">
                {Object.entries(data.summary.brokers).map(([brk, qty]) => (
                  <span
                    key={brk}
                    className="inline-flex items-center gap-1.5 rounded-full bg-light-surface-container-low px-3 py-1 text-body-sm text-light-on-surface dark:bg-dark-surface-container dark:text-dark-on-surface"
                  >
                    <span>{brokerLabel(brk)}:</span>
                    <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {formatNumber(qty, 6)}
                    </span>
                  </span>
                ))}
              </div>
            </div>

            {/* Open FIFO Lots */}
            <div>
              <h3 className="mb-2.5 font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Compras abiertas ({data.open_lots.length})
              </h3>
              <div className="overflow-hidden rounded-2xl bg-light-surface-container-low dark:bg-dark-surface-container">
                <table className="w-full text-left text-body-sm">
                  <thead className="border-b border-light-outline-variant font-label text-label-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:text-dark-on-surface-variant">
                    <tr>
                      <th className="px-3.5 py-2.5">Fecha</th>
                      <th className="px-3.5 py-2.5">Bróker</th>
                      <th className="px-3.5 py-2.5 text-right">Cantidad</th>
                      <th className="px-3.5 py-2.5 text-right">Coste</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                    {data.open_lots.slice(0, 12).map((lot, i) => (
                      <tr key={i}>
                        <td className="px-3.5 py-2.5 font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {formatShortDate(lot.acquired_at)}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <span className="broker-badge" title={brokerLabel(lot.broker)}>
                            {brokerShort(lot.broker)}
                          </span>
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                          {formatNumber(lot.quantity, 6)}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                          {formatMoney(lot.cost_basis_base, baseCurrency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Transaction History */}
            <div>
              <h3 className="mb-2.5 font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Movimientos ({data.transactions.length})
              </h3>
              <div className="divide-y divide-light-outline-variant overflow-hidden rounded-2xl bg-light-surface-container-low dark:divide-dark-outline-variant dark:bg-dark-surface-container">
                {data.transactions.slice(0, 12).map((tx) => (
                  <div
                    key={tx.id}
                    className="flex items-center justify-between px-3.5 py-2.5 text-body-sm"
                  >
                    <div>
                      <p className="flex items-center gap-2 font-medium text-light-on-surface dark:text-dark-on-surface">
                        <span>{txTypeLabel(tx.tx_type)}</span>
                        <span className="broker-badge" title={brokerLabel(tx.broker)}>
                          {brokerShort(tx.broker)}
                        </span>
                      </p>
                      <p className="mt-0.5 font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {formatShortDate(tx.executed_at)}
                      </p>
                    </div>
                    <div className="text-right font-mono text-mono-sm tabular-nums">
                      <p className="text-light-on-surface dark:text-dark-on-surface">
                        {formatNumber(tx.quantity, 6)}
                      </p>
                      <p className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {formatMoney(tx.gross_amount, tx.currency)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
