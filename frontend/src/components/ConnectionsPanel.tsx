import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleDashed,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Unlink,
  Upload,
} from "lucide-react";
import { api, type BrokerConnectionItem } from "../lib/api";
import { BROKER_GUIDES, SCHEDULE_OPTIONS, type ScheduleValue } from "../lib/brokerGuides";
import { brokerLabel, brokerShort, formatMoney, formatShortDate } from "../lib/format";
import { Trading212ConnectModal } from "./Trading212ConnectModal";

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
  const [t212ModalOpen, setT212ModalOpen] = useState(false);
  const [t212CooldownSec, setT212CooldownSec] = useState(0);
  const [syncMsg, setSyncMsg] = useState<{
    broker: string;
    tone: "ok" | "info" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    if (t212CooldownSec <= 0) return;
    const timer = window.setTimeout(() => setT212CooldownSec((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [t212CooldownSec]);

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

  const syncT212Mut = useMutation({
    mutationFn: api.syncTrading212,
    onSuccess: async (res) => {
      await qc.invalidateQueries();
      if (res.status === "processing") {
        if (res.retry_after_sec && res.retry_after_sec > 0) {
          setT212CooldownSec(res.retry_after_sec);
        }
        setSyncMsg({
          broker: "trading212",
          tone: "info",
          text:
            res.message ??
            "Trading 212 está preparando el extracto. Pulsa «Recoger extracto» en unos segundos.",
        });
        return;
      }
      setT212CooldownSec(0);
      const totalCash =
        (res.account_summary?.cash?.availableToTrade ?? 0) +
        (res.account_summary?.cash?.inPies ?? 0) +
        (res.account_summary?.cash?.reservedForOrders ?? 0);
      const summaryPart =
        res.account_summary?.currency
          ? ` · Efectivo en T212: ${formatMoney(totalCash, res.account_summary.currency)}`
          : "";
      setSyncMsg({
        broker: "trading212",
        tone: "ok",
        text:
          `Sincronizado: ${res.inserted_count ?? 0} nuevos · ` +
          `${res.duplicate_count ?? 0} duplicados omitidos${summaryPart}.`,
      });
    },
    onError: (err) => {
      void qc.invalidateQueries({ queryKey: ["connections"] });
      setSyncMsg({
        broker: "trading212",
        tone: "error",
        text:
          err instanceof Error
            ? err.message
            : "Error al sincronizar con Trading 212.",
      });
    },
  });

  const disconnectT212Mut = useMutation({
    mutationFn: api.disconnectTrading212Credentials,
    onSuccess: async () => {
      setSyncMsg({
        broker: "trading212",
        tone: "info",
        text: "API de Trading 212 desconectada. Tus operaciones importadas se conservan.",
      });
      await qc.invalidateQueries({ queryKey: ["connections"] });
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
            const isT212 = item.broker === "trading212";
            const isT212Connected = isT212 && item.has_credentials;
            const rowMsg = syncMsg?.broker === item.broker ? syncMsg : null;
            const availableSchedules = SCHEDULE_OPTIONS.filter(
              (opt) => !opt.apiOnly || item.has_credentials || item.schedule === opt.value,
            );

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
                        {item.has_credentials ? (
                          <span className="rounded-full border border-light-outline bg-light-surface-container-high px-2 py-0.5 font-mono text-[10px] text-light-on-surface dark:border-dark-outline dark:bg-dark-surface-container-highest dark:text-dark-on-surface">
                            API · {item.credential_hint ?? "conectada"}
                          </span>
                        ) : item.supports_official_api ? (
                          <span className="rounded-full border border-light-outline-variant px-2 py-0.5 font-label text-[10px] text-light-on-surface-variant dark:border-dark-outline-variant dark:text-dark-on-surface-variant">
                            {isT212 ? "API disponible" : "API próximamente"}
                          </span>
                        ) : (
                          <span className="rounded-full border border-light-outline-variant px-2 py-0.5 font-label text-[10px] text-light-on-surface-variant dark:border-dark-outline-variant dark:text-dark-on-surface-variant">
                            Extracto
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {item.batch_count > 0 || item.last_synced_at ? (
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
                                {item.last_synced_at
                                  ? formatShortDate(item.last_synced_at)
                                  : item.last_import_at
                                    ? formatShortDate(item.last_import_at)
                                    : "—"}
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
                      {item.last_error && !rowMsg && (
                        <p className="mt-1 text-[12px] text-light-loss dark:text-dark-loss">
                          {item.last_error}
                        </p>
                      )}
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
                        {availableSchedules.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    {guide && !isT212Connected && (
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

                    {isT212 && !isT212Connected && (
                      <button
                        type="button"
                        onClick={() => setT212ModalOpen(true)}
                        className="pill-btn inline-flex items-center gap-1.5 px-3 py-1.5"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        <span>Conectar API</span>
                      </button>
                    )}

                    {isT212Connected ? (
                      <>
                        <button
                          type="button"
                          onClick={() => onOpenImport(item.broker, item.recommended_from_date)}
                          className="pill-btn inline-flex items-center gap-1 px-3 py-1.5"
                          title="Subir CSV manualmente"
                        >
                          <Upload className="h-3.5 w-3.5" />
                          <span>CSV</span>
                        </button>
                        <button
                          type="button"
                          disabled={disconnectT212Mut.isPending || syncT212Mut.isPending}
                          onClick={() => disconnectT212Mut.mutate()}
                          className="pill-btn inline-flex items-center gap-1 px-2.5 py-1.5 disabled:opacity-50"
                          title="Desconectar API (conserva tus operaciones)"
                          aria-label="Desconectar API de Trading 212"
                        >
                          <Unlink className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={syncT212Mut.isPending || t212CooldownSec > 0}
                          onClick={() => {
                            setSyncMsg(null);
                            syncT212Mut.mutate();
                          }}
                          className="inline-flex items-center gap-1.5 rounded-full bg-light-primary px-3.5 py-1.5 font-label text-label-md text-light-on-primary transition-opacity duration-state-change hover:opacity-90 disabled:opacity-60 dark:bg-dark-primary dark:text-dark-on-primary"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${syncT212Mut.isPending ? "animate-spin" : ""}`}
                          />
                          <span>
                            {syncT212Mut.isPending
                              ? "Sincronizando..."
                              : t212CooldownSec > 0
                                ? `Recoger en ${t212CooldownSec}s`
                                : item.has_pending_sync
                                  ? "Recoger extracto"
                                  : "Sincronizar"}
                          </span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onOpenImport(item.broker, item.recommended_from_date)}
                        className="inline-flex items-center gap-1.5 rounded-full bg-light-primary px-3.5 py-1.5 font-label text-label-md text-light-on-primary transition-opacity duration-state-change hover:opacity-90 dark:bg-dark-primary dark:text-dark-on-primary"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>{item.batch_count > 0 ? "Actualizar" : "Subir CSV"}</span>
                      </button>
                    )}
                  </div>
                </div>

                {rowMsg && (
                  <div
                    className={`mt-3 rounded-xl border px-3.5 py-2.5 text-body-sm ${
                      rowMsg.tone === "error"
                        ? "border-light-loss/30 bg-light-loss-container text-light-on-loss-container dark:border-dark-loss/30 dark:bg-dark-loss-container dark:text-dark-on-loss-container"
                        : "border-light-outline-variant bg-light-surface-container-low text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                    }`}
                  >
                    {rowMsg.text}
                  </div>
                )}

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

      <Trading212ConnectModal
        open={t212ModalOpen}
        onClose={() => setT212ModalOpen(false)}
        onConnected={(hint) => {
          setSyncMsg({
            broker: "trading212",
            tone: "ok",
            text: `Trading 212 conectado (${hint ?? "solo lectura"}). Ya puedes pulsar «Sincronizar».`,
          });
          void qc.invalidateQueries({ queryKey: ["connections"] });
        }}
      />
    </section>
  );
}
