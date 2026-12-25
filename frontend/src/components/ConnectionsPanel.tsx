import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleDashed,
  Loader2,
  Plus,
  Upload,
} from "lucide-react";
import { api, type BrokerConnectionItem } from "../lib/api";
import { BROKER_GUIDES, SCHEDULE_OPTIONS, type ScheduleValue } from "../lib/brokerGuides";
import { brokerLabel, brokerShort, formatShortDate } from "../lib/format";

interface ConnectionsPanelProps {
  onOpenImport: (broker?: string | null, recommendedFromDate?: string | null) => void;
}

function StatusBadge({ item }: { item: BrokerConnectionItem }) {
  if (item.freshness_status === "not_connected") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-light-surface-container-low px-2.5 py-0.5 font-label text-[11px] text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
        <CircleDashed className="h-3 w-3" />
        Sin conectar
      </span>
    );
  }
  if (item.freshness_status === "error") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-light-loss-container px-2.5 py-0.5 font-label text-[11px] text-light-on-loss-container dark:bg-dark-loss-container dark:text-dark-on-loss-container">
        <AlertTriangle className="h-3 w-3" />
        Revisar
      </span>
    );
  }
  if (item.freshness_status === "due") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-light-outline bg-light-surface-container-high px-2.5 py-0.5 font-label text-[11px] text-light-on-surface dark:border-dark-outline dark:bg-dark-surface-container-highest dark:text-dark-on-surface">
        <CalendarClock className="h-3 w-3" />
        Toca actualizar
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-light-gain-container px-2.5 py-0.5 font-label text-[11px] text-light-on-gain-container dark:bg-dark-gain-container dark:text-dark-on-gain-container">
      <CheckCircle2 className="h-3 w-3" />
      Al día
    </span>
  );
}

export function ConnectionsPanel({ onOpenImport }: ConnectionsPanelProps) {
  const qc = useQueryClient();
  const [expandedGuide, setExpandedGuide] = useState<string | null>(null);
  const [savingBroker, setSavingBroker] = useState<string | null>(null);

  const connectionsQ = useQuery({
    queryKey: ["connections"],
    queryFn: api.getConnections,
  });

  const updateMut = useMutation({
    mutationFn: ({ broker, schedule }: { broker: string; schedule: ScheduleValue }) =>
      api.updateConnection(broker, { schedule }),
    onMutate: ({ broker }) => setSavingBroker(broker),
    onSettled: () => setSavingBroker(null),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["connections"] });
    },
  });

  const connections = connectionsQ.data?.connections ?? [];
  const summary = connectionsQ.data?.summary;

  return (
    <section className="surface-card flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Conexiones y extractos
          </h2>
          <p className="mt-0.5 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {summary
              ? `${summary.connected_count} de ${summary.total_supported} conectadas` +
                (summary.due_count > 0
                  ? ` · ${summary.due_count} ${summary.due_count === 1 ? "pendiente de actualizar" : "pendientes de actualizar"}`
                  : " · todas al día")
              : "Programa la frecuencia de actualización y controla qué plataformas tienes al día."}
          </p>
        </div>

        <button
          type="button"
          onClick={() => onOpenImport(null, null)}
          className="primary-btn px-4 py-2"
        >
          <Plus className="h-4 w-4" />
          <span>Importar varios</span>
        </button>
      </div>

      {connectionsQ.isLoading && (
        <div className="flex items-center gap-2 py-4 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Cargando estado de tus cuentas...</span>
        </div>
      )}

      {connectionsQ.isError && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-light-loss/30 bg-light-loss-container p-3 text-body-sm text-light-on-loss-container dark:border-dark-loss/30 dark:bg-dark-loss-container dark:text-dark-on-loss-container">
          <span>
            {connectionsQ.error instanceof Error
              ? connectionsQ.error.message
              : "No se pudo cargar el estado de conexiones."}
          </span>
          <button
            type="button"
            onClick={() => void connectionsQ.refetch()}
            className="pill-btn px-3 py-1"
          >
            Reintentar
          </button>
        </div>
      )}

      {!connectionsQ.isLoading && !connectionsQ.isError && (
        <div className="divide-y divide-light-outline-variant rounded-xl border border-light-outline-variant dark:divide-dark-outline-variant dark:border-dark-outline-variant">
          {connections.map((item) => {
            const guide = BROKER_GUIDES[item.broker];
            const guideOpen = expandedGuide === item.broker;
            return (
              <div key={item.broker} className="p-4">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  {/* Broker identity + status */}
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="flex h-9 w-11 shrink-0 items-center justify-center rounded-lg border border-light-outline-variant bg-light-surface-container-low font-mono text-[11px] font-medium text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface">
                      {brokerShort(item.broker)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-light-on-surface dark:text-dark-on-surface">
                          {brokerLabel(item.broker)}
                        </span>
                        <StatusBadge item={item} />
                        {item.supports_official_api ? (
                          <span className="rounded-full border border-light-outline-variant px-2 py-0.5 font-label text-[10px] text-light-on-surface-variant dark:border-dark-outline-variant dark:text-dark-on-surface-variant">
                            API próximamente
                          </span>
                        ) : (
                          <span className="rounded-full border border-light-outline-variant px-2 py-0.5 font-label text-[10px] text-light-on-surface-variant dark:border-dark-outline-variant dark:text-dark-on-surface-variant">
                            Extracto
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {item.is_connected ? (
                          <>
                            <span>
                              Último mov.:{" "}
                              <span className="font-mono tabular-nums text-light-on-surface dark:text-dark-on-surface">
                                {item.last_event_at ? formatShortDate(item.last_event_at) : "—"}
                              </span>
                            </span>
                            <span className="mx-1.5 opacity-50">·</span>
                            <span>
                              Última carga:{" "}
                              <span className="font-mono tabular-nums text-light-on-surface dark:text-dark-on-surface">
                                {item.last_import_at ? formatShortDate(item.last_import_at) : "—"}
                              </span>
                            </span>
                            <span className="mx-1.5 opacity-50">·</span>
                            <span className="font-mono tabular-nums">{item.tx_count}</span> ops
                            {item.last_warnings_count > 0 && (
                              <>
                                <span className="mx-1.5 opacity-50">·</span>
                                <span>{item.last_warnings_count} avisos</span>
                              </>
                            )}
                          </>
                        ) : (
                          guide?.fileHint ?? "Sin extractos importados todavía."
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Schedule + Actions */}
                  <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
                    <label className="flex items-center gap-2 text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      <span className="sr-only">Frecuencia de {brokerLabel(item.broker)}</span>
                      <select
                        value={item.schedule}
                        disabled={savingBroker === item.broker}
                        onChange={(e) =>
                          updateMut.mutate({
                            broker: item.broker,
                            schedule: e.target.value as ScheduleValue,
                          })
                        }
                        className="rounded-full border border-light-outline-variant bg-light-surface-container-low px-3 py-1.5 font-label text-label-md text-light-on-surface outline-none focus:ring-2 focus:ring-light-primary disabled:opacity-60 dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface dark:focus:ring-dark-primary"
                      >
                        {SCHEDULE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    {guide && (
                      <button
                        type="button"
                        onClick={() => setExpandedGuide(guideOpen ? null : item.broker)}
                        className="pill-btn inline-flex items-center gap-1 px-3 py-1.5"
                      >
                        <span>Guía</span>
                        {guideOpen ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onOpenImport(item.broker, item.recommended_from_date)}
                      className="inline-flex items-center gap-1.5 rounded-full bg-light-primary px-3.5 py-1.5 font-label text-label-md text-light-on-primary transition-opacity duration-state-change hover:opacity-90 dark:bg-dark-primary dark:text-dark-on-primary"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      <span>{item.is_connected ? "Actualizar" : "Conectar"}</span>
                    </button>
                  </div>
                </div>

                {guide && guideOpen && (
                  <div className="mt-3 rounded-xl border border-light-outline-variant bg-light-surface-container-low p-3.5 text-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-high/50 dark:text-dark-on-surface-variant">
                    <ol className="list-decimal space-y-1 pl-5">
                      {guide.steps.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ol>
                    <p className="mt-2 text-[12px] opacity-80">
                      {item.recommended_from_date
                        ? `Sugerencia: descarga movimientos desde ${formatShortDate(item.recommended_from_date)}.`
                        : `Formato recomendado: ${guide.fileHint}.`}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
