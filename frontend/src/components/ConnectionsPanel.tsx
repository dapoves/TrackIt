import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  Unlink,
  Upload,
} from "lucide-react";
import { api, type BrokerConnectionItem, type ImportBatchItem } from "../lib/api";
import { BROKER_GUIDES, SCHEDULE_OPTIONS, type ScheduleValue } from "../lib/brokerGuides";
import { brokerLabel, formatMoney, formatShortDate } from "../lib/format";
import { BrokerBanner, BrokerLogoTile } from "./BrokerBrand";

interface ConnectionsPanelProps {
  onOpenImport: (broker?: string | null, recommendedFromDate?: string | null) => void;
}

function formatCompactDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso)
    ? (() => {
        const [y, m, day] = iso.split("-").map(Number);
        return new Date(y, m - 1, day);
      })()
    : new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const day = String(d.getDate()).padStart(2, "0");
  const month = new Intl.DateTimeFormat("es-ES", { month: "short" })
    .format(d)
    .replace(/\.$/, "")
    .toLowerCase();
  const year = String(d.getFullYear()).slice(-2);
  return `${day} ${month} ${year}`;
}

function StatusBadge({ item }: { item: BrokerConnectionItem }) {
  if (item.freshness_status === "error") {
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-light-loss-container px-2.5 py-0.5 font-label text-[11px] text-light-on-loss-container dark:bg-dark-loss-container dark:text-dark-on-loss-container">
        <AlertTriangle className="h-3 w-3" />
        Revisar
      </span>
    );
  }
  if (item.freshness_status === "due") {
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-light-outline bg-light-surface-container-high px-2.5 py-0.5 font-label text-[11px] text-light-on-surface dark:border-dark-outline dark:bg-dark-surface-container-highest dark:text-dark-on-surface">
        <CalendarClock className="h-3 w-3" />
        Toca actualizar
      </span>
    );
  }
  const updatedLabel = formatCompactDate(item.last_synced_at ?? item.last_import_at);
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-light-gain-container px-2.5 py-0.5 font-label text-[11px] tabular-nums text-light-on-gain-container dark:bg-dark-gain-container dark:text-dark-on-gain-container">
      <CheckCircle2 className="h-3 w-3 shrink-0" />
      {updatedLabel ? `Actualizado: ${updatedLabel}` : "Conectada"}
    </span>
  );
}

export function ConnectionsPanel({ onOpenImport }: ConnectionsPanelProps) {
  const qc = useQueryClient();
  const [expandedGuide, setExpandedGuide] = useState<string | null>(null);
  const [expandedBatches, setExpandedBatches] = useState<string | null>(null);
  const [savingBroker, setSavingBroker] = useState<string | null>(null);
  const [deletingBatchId, setDeletingBatchId] = useState<string | null>(null);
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

  const importsQ = useQuery({
    queryKey: ["imports"],
    queryFn: api.listImports,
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

  const deleteBatchMut = useMutation({
    mutationFn: (id: string) => api.deleteImport(id),
    onMutate: (id) => setDeletingBatchId(id),
    onSettled: () => setDeletingBatchId(null),
    onSuccess: async () => {
      await qc.invalidateQueries();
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
      const summaryPart = res.account_summary?.currency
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

  const batchesByBroker = useMemo(() => {
    const map: Record<string, ImportBatchItem[]> = {};
    for (const batch of importsQ.data ?? []) {
      if (!map[batch.broker]) map[batch.broker] = [];
      map[batch.broker].push(batch);
    }
    for (const list of Object.values(map)) {
      list.sort((a, b) => b.created_at.localeCompare(a.created_at));
    }
    return map;
  }, [importsQ.data]);

  // Show only connected accounts (or accounts that still have imported batches)
  const connected = useMemo(
    () =>
      (connectionsQ.data?.connections ?? []).filter(
        (c) => c.is_connected || (batchesByBroker[c.broker]?.length ?? 0) > 0,
      ),
    [connectionsQ.data, batchesByBroker],
  );

  const dueCount = connected.filter((c) => c.freshness_status === "due").length;
  const totalBatches = (importsQ.data ?? []).length;

  return (
    <section className="surface-card flex flex-col gap-5 p-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Conexiones y extractos
          </h2>
          <p className="mt-0.5 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {connectionsQ.isLoading
              ? "Comprobando el estado de tus cuentas..."
              : connected.length === 0
                ? "Todavía no tienes ninguna cuenta conectada."
                : `${connected.length} ${connected.length === 1 ? "cuenta conectada" : "cuentas conectadas"}` +
                  (totalBatches > 0
                    ? ` · ${totalBatches} ${totalBatches === 1 ? "extracto" : "extractos"}`
                    : "") +
                  (dueCount > 0
                    ? ` · ${dueCount} ${dueCount === 1 ? "pendiente de actualizar" : "pendientes de actualizar"}`
                    : " · todas al día")}
          </p>
          <p className="mt-0.5 text-[12px] text-light-on-surface-variant/80 dark:text-dark-on-surface-variant/80">
            Las cuentas con API y frecuencia programada se sincronizan solas entre las 06:00 y las
            07:00 (hora de Madrid).
          </p>
        </div>

        <button
          type="button"
          onClick={() => onOpenImport(null, null)}
          className="primary-btn px-4 py-2"
        >
          <Plus className="h-4 w-4" />
          <span>Importar o conectar</span>
        </button>
      </div>

      {/* Loading */}
      {connectionsQ.isLoading && (
        <div className="flex items-center gap-2 py-4 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Cargando cuentas conectadas...</span>
        </div>
      )}

      {/* Error */}
      {connectionsQ.isError && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-light-loss/30 bg-light-loss-container p-3.5 text-body-sm text-light-on-loss-container dark:border-dark-loss/30 dark:bg-dark-loss-container dark:text-dark-on-loss-container">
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

      {/* Empty state */}
      {!connectionsQ.isLoading && !connectionsQ.isError && connected.length === 0 && (
        <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-light-outline-variant bg-light-surface-container-low/50 px-6 py-10 text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-high/30">
          <FileSpreadsheet className="h-8 w-8 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
          <div className="space-y-1">
            <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Aún no hay cuentas conectadas
            </p>
            <p className="mx-auto max-w-md text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Adjunta extractos de Trade Republic, Trading 212, Revolut, Revolut X o Interactive
              Brokers, o conecta tu cuenta de Trading 212 por API.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenImport(null, null)}
            className="primary-btn mt-1 px-5"
          >
            <Plus className="h-4 w-4" />
            <span>Importar o conectar</span>
          </button>
        </div>
      )}

      {/* Connected Accounts */}
      {!connectionsQ.isLoading && !connectionsQ.isError && connected.length > 0 && (
        <div className="space-y-3">
          {connected.map((item) => {
            const guide = BROKER_GUIDES[item.broker];
            const guideOpen = expandedGuide === item.broker;
            const batches = batchesByBroker[item.broker] ?? [];
            const batchesOpen = expandedBatches === item.broker;
            const isT212 = item.broker === "trading212";
            const isT212Connected = isT212 && item.has_credentials;
            const rowMsg = syncMsg?.broker === item.broker ? syncMsg : null;
            const availableSchedules = SCHEDULE_OPTIONS.filter(
              (opt) => !opt.apiOnly || item.has_credentials || item.schedule === opt.value,
            );

            return (
              <article
                key={item.broker}
                className="rounded-2xl border border-light-outline-variant/80 bg-light-surface-container-low/45 p-4 transition-colors duration-state-change dark:border-dark-outline-variant dark:bg-dark-surface-container-high/35 sm:p-5"
              >
                {/* Top Row: Identity + Actions */}
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                  {/* Identity */}
                  <div className="flex min-w-0 items-center gap-3.5">
                    <BrokerLogoTile broker={item.broker} size="lg" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                          {brokerLabel(item.broker)}
                        </h3>
                        <StatusBadge item={item} />
                        {item.has_credentials ? (
                          <span className="rounded-full bg-light-surface-container-lowest px-2.5 py-0.5 font-mono text-[10px] text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
                            API · {item.credential_hint ?? "conectada"}
                          </span>
                        ) : (
                          <span className="rounded-full bg-light-surface-container-lowest px-2.5 py-0.5 font-label text-[10px] text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
                            Extracto
                          </span>
                        )}
                      </div>

                      {/* Metadata */}
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        <span className="whitespace-nowrap">
                          Último mov.:{" "}
                          <span className="font-mono tabular-nums text-light-on-surface dark:text-dark-on-surface">
                            {item.last_event_at ? formatShortDate(item.last_event_at) : "—"}
                          </span>
                        </span>
                        <span aria-hidden="true" className="hidden opacity-35 sm:inline">·</span>
                        <span className="whitespace-nowrap">
                          <span className="font-mono tabular-nums text-light-on-surface dark:text-dark-on-surface">
                            {item.tx_count}
                          </span>{" "}
                          ops
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Controls */}
                  <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
                    <label className="flex items-center">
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
                        className="h-9 rounded-full border border-light-outline-variant/80 bg-light-surface-container-lowest px-3.5 py-0 font-label text-label-md leading-[34px] text-light-on-surface outline-none transition-colors focus:ring-2 focus:ring-light-primary disabled:opacity-60 dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus:ring-dark-primary"
                      >
                        {availableSchedules.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    {isT212Connected ? (
                      <>
                        <button
                          type="button"
                          disabled={disconnectT212Mut.isPending || syncT212Mut.isPending}
                          onClick={() => disconnectT212Mut.mutate()}
                          className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-light-outline-variant/80 bg-light-surface-container-lowest text-light-on-surface-variant transition-colors hover:border-light-loss/30 hover:bg-light-loss-container hover:text-light-on-loss-container disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-loss-container dark:hover:text-dark-on-loss-container"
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
                          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-light-primary px-4 font-label text-label-md text-light-on-primary transition-opacity duration-state-change hover:opacity-90 disabled:opacity-60 dark:bg-dark-primary dark:text-dark-on-primary"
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
                        className="inline-flex h-9 items-center gap-1.5 rounded-full bg-light-primary px-4 font-label text-label-md text-light-on-primary transition-opacity duration-state-change hover:opacity-90 dark:bg-dark-primary dark:text-dark-on-primary"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>Actualizar</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Inline status / error message */}
                {item.last_error && !rowMsg && (
                  <p className="mt-3 rounded-xl border border-light-loss/30 bg-light-loss-container px-3.5 py-2.5 text-body-sm text-light-on-loss-container dark:border-dark-loss/30 dark:bg-dark-loss-container dark:text-dark-on-loss-container">
                    {item.last_error}
                  </p>
                )}

                {rowMsg && (
                  <div
                    className={`mt-3 rounded-xl border px-3.5 py-2.5 text-body-sm ${
                      rowMsg.tone === "error"
                        ? "border-light-loss/30 bg-light-loss-container text-light-on-loss-container dark:border-dark-loss/30 dark:bg-dark-loss-container dark:text-dark-on-loss-container"
                        : "border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
                    }`}
                  >
                    {rowMsg.text}
                  </div>
                )}

                {/* Subtle Footer Strip: Extractos / Deshacer + Guía */}
                {(batches.length > 0 || (guide && !isT212Connected)) && (
                  <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-light-outline-variant/60 pt-3 dark:border-dark-outline-variant/70">
                    {batches.length > 0 && (
                      <button
                        type="button"
                        aria-expanded={batchesOpen}
                        onClick={() => {
                          setExpandedBatches(batchesOpen ? null : item.broker);
                          if (!batchesOpen) setExpandedGuide(null);
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-label text-[12px] transition-colors duration-state-change ${
                          batchesOpen
                            ? "bg-light-surface-container-highest text-light-on-surface dark:bg-dark-surface-container-highest dark:text-dark-on-surface"
                            : "text-light-on-surface-variant hover:bg-light-surface-container-lowest hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:hover:text-dark-on-surface"
                        }`}
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" />
                        <span>
                          Extractos importados ({batches.length})
                        </span>
                        {batchesOpen ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}

                    {guide && !isT212Connected && (
                      <button
                        type="button"
                        aria-expanded={guideOpen}
                        onClick={() => {
                          setExpandedGuide(guideOpen ? null : item.broker);
                          if (!guideOpen) setExpandedBatches(null);
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-label text-[12px] transition-colors duration-state-change ${
                          guideOpen
                            ? "bg-light-surface-container-highest text-light-on-surface dark:bg-dark-surface-container-highest dark:text-dark-on-surface"
                            : "text-light-on-surface-variant hover:bg-light-surface-container-lowest hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:hover:text-dark-on-surface"
                        }`}
                      >
                        <span>Guía de descarga</span>
                        {guideOpen ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                  </div>
                )}

                {/* Expanded Batches (Unified Extractos importados + Deshacer) */}
                {batchesOpen && batches.length > 0 && (
                  <div className="mt-3 overflow-hidden rounded-xl border border-light-outline-variant/70 bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container">
                    {/* Mobile stacked cards (no horizontal scroll needed to reach Deshacer) */}
                    <div className="divide-y divide-light-outline-variant/60 dark:divide-dark-outline-variant/70 sm:hidden">
                      {batches.map((b) => {
                        const isDeleting = deletingBatchId === b.id;
                        return (
                          <div key={b.id} className="flex items-start justify-between gap-3 p-3.5">
                            <div className="min-w-0 space-y-1">
                              <p
                                title={b.source_filename}
                                className="truncate font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface"
                              >
                                {b.source_filename}
                              </p>
                              <p className="font-mono text-[11px] tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                {formatShortDate(b.created_at)} · +{b.inserted_count} nuevos ·{" "}
                                {b.skipped_count} omit.
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={deleteBatchMut.isPending}
                              onClick={() => {
                                if (
                                  window.confirm(
                                    `¿Deshacer el lote "${b.source_filename}" de ${brokerLabel(item.broker)}?`,
                                  )
                                ) {
                                  deleteBatchMut.mutate(b.id);
                                }
                              }}
                              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-light-outline-variant/70 px-2.5 py-1 text-[12px] font-medium text-light-on-surface-variant transition-colors hover:bg-light-loss-container hover:text-light-on-loss-container disabled:opacity-50 dark:border-dark-outline-variant dark:text-dark-on-surface-variant dark:hover:bg-dark-loss-container dark:hover:text-dark-on-loss-container"
                            >
                              {isDeleting ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="h-3.5 w-3.5" />
                              )}
                              <span>Deshacer</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    {/* Desktop/tablet table */}
                    <div className="hidden overflow-x-auto sm:block">
                      <table className="w-full border-collapse text-left text-body-sm">
                        <thead>
                          <tr className="border-b border-light-outline-variant/70 bg-light-surface-container-low/60 font-label text-[11px] uppercase tracking-wider text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-high/40 dark:text-dark-on-surface-variant">
                            <th className="py-2.5 pl-4 pr-3">Fecha</th>
                            <th className="px-3 py-2.5">Archivo</th>
                            <th className="px-3 py-2.5 text-right">Nuevos</th>
                            <th className="px-3 py-2.5 text-right">Omitidos</th>
                            <th className="px-3 py-2.5 text-right">Snapshots</th>
                            <th className="py-2.5 pl-3 pr-4 text-right">Acción</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-light-outline-variant/60 dark:divide-dark-outline-variant/70">
                          {batches.map((b) => {
                            const isDeleting = deletingBatchId === b.id;
                            return (
                              <tr
                                key={b.id}
                                className="transition-colors hover:bg-light-surface-container-low/60 dark:hover:bg-dark-surface-container-high/40"
                              >
                                <td className="whitespace-nowrap py-2.5 pl-4 pr-3 font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                  {formatShortDate(b.created_at)}
                                </td>
                                <td
                                  title={b.source_filename}
                                  className="max-w-[260px] truncate px-3 py-2.5 font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface"
                                >
                                  {b.source_filename}
                                </td>
                                <td className="px-3 py-2.5 text-right font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                                  {b.inserted_count}
                                </td>
                                <td className="px-3 py-2.5 text-right font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                  {b.skipped_count}
                                </td>
                                <td className="px-3 py-2.5 text-right font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                  {b.snapshot_count}
                                </td>
                                <td className="py-2 pl-3 pr-4 text-right">
                                  <button
                                    type="button"
                                    disabled={deleteBatchMut.isPending}
                                    onClick={() => {
                                      if (
                                        window.confirm(
                                          `¿Deshacer el lote "${b.source_filename}" de ${brokerLabel(item.broker)}?`,
                                        )
                                      ) {
                                        deleteBatchMut.mutate(b.id);
                                      }
                                    }}
                                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-body-sm font-medium text-light-on-surface-variant transition-colors duration-state-change hover:bg-light-loss-container hover:text-light-on-loss-container disabled:opacity-50 dark:text-dark-on-surface-variant dark:hover:bg-dark-loss-container dark:hover:text-dark-on-loss-container"
                                  >
                                    {isDeleting ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                      <Trash2 className="h-3.5 w-3.5" />
                                    )}
                                    <span>Deshacer</span>
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Expanded Download Guide */}
                {guide && guideOpen && (
                  <div className="mt-3 rounded-xl border border-light-outline-variant/70 bg-light-surface-container-lowest p-4 text-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
                    <div className="mb-3 flex flex-wrap items-center gap-3.5">
                      <BrokerBanner
                        broker={item.broker}
                        fit="cover"
                        heightClass="aspect-[320/96] w-[210px] shrink-0 rounded-lg"
                      />
                      <p className="text-[12px] leading-relaxed">
                        {item.recommended_from_date
                          ? `Sugerencia: descarga movimientos desde ${formatShortDate(item.recommended_from_date)}.`
                          : `Formato recomendado: ${guide.fileHint}.`}
                      </p>
                    </div>
                    <ol className="list-decimal space-y-1.5 pl-5">
                      {guide.steps.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ol>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
