import { useEffect, useState, type DragEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  FileUp,
  KeyRound,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { api, type ImportPreviewResponse } from "../lib/api";
import { BROKER_GUIDES } from "../lib/brokerGuides";
import type { ThemeMode } from "../lib/chartTheme";
import { brokerLabel, deltaTone, formatShortDate } from "../lib/format";
import { BrokerBadge, BrokerBanner, BrokerLogoTile } from "./BrokerBrand";
import { Trading212ConnectForm } from "./Trading212ConnectModal";

interface ImportModalProps {
  open: boolean;
  onClose: () => void;
  focusBroker?: string | null;
  recommendedFromDate?: string | null;
  theme?: ThemeMode;
  initialTab?: "upload" | "connect";
}

type QueueItemStatus = "analyzing" | "ready" | "importing" | "done" | "error";

interface QueueItem {
  id: string;
  file: File;
  status: QueueItemStatus;
  preview?: ImportPreviewResponse;
  includeBanking: boolean;
  skipOverlaps: boolean;
  resultMessage?: string;
  error?: string;
}

function makeItemId(file: File): string {
  return `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2, 7)}`;
}

export function ImportModal({
  open,
  onClose,
  focusBroker = null,
  recommendedFromDate = null,
  theme = "dark",
  initialTab = "upload",
}: ImportModalProps) {
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState<"upload" | "connect">(initialTab);
  const [selectedProvider, setSelectedProvider] = useState<"trading212" | null>(null);
  const [connectSuccess, setConnectSuccess] = useState<{
    hint: string | null;
    syncedMessage?: string;
  } | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [items, setItems] = useState<QueueItem[]>([]);
  const [committing, setCommitting] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [showGuide, setShowGuide] = useState(Boolean(focusBroker));

  const connectionsQ = useQuery({
    queryKey: ["connections"],
    queryFn: api.getConnections,
    enabled: open && !focusBroker,
    staleTime: 30_000,
  });

  const syncT212Mut = useMutation({
    mutationFn: api.syncTrading212,
    onSuccess: async (res) => {
      await qc.invalidateQueries();
      setConnectError(null);
      if (res.status === "processing") {
        setConnectSuccess((prev) => ({
          hint: prev?.hint ?? null,
          syncedMessage:
            res.message ??
            "Trading 212 está preparando tu extracto. Podrás recogerlo desde Ajustes en unos segundos.",
        }));
        return;
      }
      setConnectSuccess((prev) => ({
        hint: prev?.hint ?? null,
        syncedMessage: `Sincronizado: ${res.inserted_count ?? 0} nuevos · ${res.duplicate_count ?? 0} duplicados omitidos.`,
      }));
    },
    onError: (err) => {
      setConnectError(
        err instanceof Error ? err.message : "Error al sincronizar con Trading 212.",
      );
    },
  });

  useEffect(() => {
    if (open) {
      setShowGuide(Boolean(focusBroker));
      setActiveTab(focusBroker ? "upload" : initialTab);
      setSelectedProvider(null);
      setConnectSuccess(null);
      setConnectError(null);
    }
  }, [open, focusBroker, initialTab]);

  if (!open) return null;

  const t212Conn = (connectionsQ.data?.connections ?? []).find(
    (c) => c.broker === "trading212",
  );
  const t212Connected = Boolean(t212Conn?.has_credentials);

  const activeGuide = focusBroker ? BROKER_GUIDES[focusBroker] : null;
  const readyItems = items.filter((it) => it.status === "ready" && it.preview);
  const analyzingCount = items.filter((it) => it.status === "analyzing").length;
  const doneCount = items.filter((it) => it.status === "done").length;

  function patchItem(id: string, patch: Partial<QueueItem>) {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  }

  function removeItem(id: string) {
    setItems((prev) => prev.filter((it) => it.id !== id));
  }

  async function addFiles(fileList: FileList | File[]) {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const existingKeys = new Set(
      items.map((it) => `${it.file.name}-${it.file.size}-${it.file.lastModified}`),
    );
    const uniqueFiles = incoming.filter((f) => {
      const key = `${f.name}-${f.size}-${f.lastModified}`;
      if (existingKeys.has(key)) return false;
      existingKeys.add(key);
      return true;
    });
    if (uniqueFiles.length === 0) return;

    const newEntries: QueueItem[] = uniqueFiles.map((file) => ({
      id: makeItemId(file),
      file,
      status: "analyzing",
      includeBanking: true,
      skipOverlaps: true,
    }));

    setItems((prev) => [...prev, ...newEntries]);

    await Promise.all(
      newEntries.map(async (entry) => {
        try {
          const preview = await api.previewImport(entry.file);
          patchItem(entry.id, { status: "ready", preview });
        } catch (err) {
          patchItem(entry.id, {
            status: "error",
            error: err instanceof Error ? err.message : "No se pudo analizar el archivo.",
          });
        }
      }),
    );
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragActive(false);
    if (e.dataTransfer.files?.length) {
      void addFiles(e.dataTransfer.files);
    }
  }

  async function handleCommitAll() {
    if (readyItems.length === 0 || committing) return;
    setCommitting(true);

    // Process Revolut X before Revolut so cross-broker crypto overlap detection stays exact.
    const ordered = [...readyItems].sort((a, b) => {
      const score = (broker?: string) => (broker === "revolut_x" ? 0 : broker === "revolut" ? 2 : 1);
      return score(a.preview?.broker) - score(b.preview?.broker);
    });

    let anySuccess = false;
    try {
      for (const entry of ordered) {
        patchItem(entry.id, { status: "importing", error: undefined });
        try {
          const res = await api.commitImport(entry.file, {
            includeBanking: entry.includeBanking,
            skipOverlaps: entry.skipOverlaps,
          });
          anySuccess = true;
          const overlaps = Number(res.overlaps_skipped ?? 0);
          patchItem(entry.id, {
            status: "done",
            resultMessage:
              `${String(res.inserted_count ?? 0)} nuevos · ` +
              `${String(res.duplicate_count ?? 0)} duplicados` +
              (overlaps > 0 ? ` · ${String(overlaps)} solapes omitidos` : ""),
          });
        } catch (err) {
          patchItem(entry.id, {
            status: "error",
            error: err instanceof Error ? err.message : "Error al importar el extracto.",
          });
        }
      }
      if (anySuccess) {
        await qc.invalidateQueries();
      }
    } finally {
      setCommitting(false);
    }
  }

  function handleClose() {
    if (committing || syncT212Mut.isPending) return;
    setItems([]);
    setSelectedProvider(null);
    setConnectSuccess(null);
    setConnectError(null);
    onClose();
  }

  const showTabs = !focusBroker;
  const isConnectMode = showTabs && activeTab === "connect";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={focusBroker ? `Actualizar ${brokerLabel(focusBroker)}` : "Importar o conectar"}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-light-outline-variant bg-light-surface-container-lowest p-6 dark:border-dark-outline-variant dark:bg-dark-surface-container">
        {/* Header */}
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
              {focusBroker
                ? `Actualizar ${brokerLabel(focusBroker)}`
                : "Importar o conectar"}
            </h2>
            <p className="mt-0.5 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {focusBroker && recommendedFromDate
                ? `Último movimiento registrado: ${formatShortDate(recommendedFromDate)}. Puedes soltar varios archivos a la vez.`
                : isConnectMode
                  ? "Sincronización automática de solo lectura con tus claves cifradas."
                  : "Adjunta extractos CSV/TXT o conecta tu cuenta de Trading 212 por API."}
            </p>
          </div>
          <button
            type="button"
            aria-label="Cerrar modal"
            disabled={committing || syncT212Mut.isPending}
            onClick={handleClose}
            className="rounded-full p-1.5 text-light-on-surface-variant transition-colors duration-state-change hover:bg-light-surface-container-low hover:text-light-on-surface disabled:opacity-50 dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-dark-on-surface"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Mode Switch */}
        {showTabs && (
          <div
            role="tablist"
            aria-label="Método de importación"
            className="mb-4 inline-flex w-full rounded-full bg-light-surface-container-low p-1 dark:bg-dark-surface-container-high"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "upload"}
              disabled={committing || syncT212Mut.isPending}
              onClick={() => {
                setActiveTab("upload");
                setSelectedProvider(null);
              }}
              className={`flex flex-1 items-center justify-center gap-2 rounded-full px-4 py-2 font-label text-label-md transition-colors duration-state-change ${
                activeTab === "upload"
                  ? "bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
                  : "text-light-on-surface-variant hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface"
              }`}
            >
              <Upload className="h-4 w-4" />
              <span>Subir extractos</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "connect"}
              disabled={committing || syncT212Mut.isPending}
              onClick={() => setActiveTab("connect")}
              className={`flex flex-1 items-center justify-center gap-2 rounded-full px-4 py-2 font-label text-label-md transition-colors duration-state-change ${
                activeTab === "connect"
                  ? "bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
                  : "text-light-on-surface-variant hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface"
              }`}
            >
              <KeyRound className="h-4 w-4" />
              <span>Conectar cuenta</span>
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto pr-1">
          {!isConnectMode ? (
            <>
              {focusBroker && (
                <div className="flex flex-wrap items-center gap-3.5 rounded-xl border border-light-outline-variant/70 bg-light-surface-container-low p-3 dark:border-dark-outline-variant dark:bg-dark-surface-container-high/40">
                  <BrokerBanner
                    broker={focusBroker}
                    fit="cover"
                    heightClass="aspect-[320/96] w-[210px] shrink-0 rounded-lg"
                  />
                  <div className="min-w-0 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                      {brokerLabel(focusBroker)}
                    </p>
                    <p className="text-[12px]">
                      {recommendedFromDate
                        ? `Descarga movimientos desde ${formatShortDate(recommendedFromDate)}.`
                        : "Detección automática y sin duplicados."}
                    </p>
                  </div>
                </div>
              )}

              {activeGuide && (
                <div className="rounded-xl border border-light-outline-variant bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container-high/50">
                  <button
                    type="button"
                    onClick={() => setShowGuide((v) => !v)}
                    className="flex w-full items-center justify-between px-4 py-2.5 text-left text-body-sm font-medium text-light-on-surface dark:text-dark-on-surface"
                  >
                    <span>Cómo descargar el extracto de {brokerLabel(focusBroker ?? "")}</span>
                    {showGuide ? (
                      <ChevronUp className="h-4 w-4 text-light-on-surface-variant" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-light-on-surface-variant" />
                    )}
                  </button>
                  {showGuide && (
                    <div className="border-t border-light-outline-variant px-4 py-3 text-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:text-dark-on-surface-variant">
                      <ol className="list-decimal space-y-1 pl-5">
                        {activeGuide.steps.map((step) => (
                          <li key={step}>{step}</li>
                        ))}
                      </ol>
                      <p className="mt-2 text-[12px] opacity-80">Formato: {activeGuide.fileHint}</p>
                    </div>
                  )}
                </div>
              )}

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
                className={`flex flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-7 text-center transition-colors duration-state-change ${
                  dragActive
                    ? "border-light-primary bg-light-surface-container-high dark:border-dark-primary dark:bg-dark-surface-container-high"
                    : "border-light-outline bg-light-surface-container-low hover:border-light-primary dark:border-dark-outline dark:bg-dark-surface-container-high/50 dark:hover:border-dark-primary"
                }`}
              >
                <FileUp className="mb-2.5 h-7 w-7 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                <p className="text-body-md text-light-on-surface dark:text-dark-on-surface">
                  Arrastra tus extractos aquí
                </p>
                <p className="mt-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Selección múltiple compatible · CSV, .plain o .txt (detección automática de bróker)
                </p>
                <label className="mt-3 cursor-pointer rounded-full bg-light-primary px-4 py-1.5 font-label text-label-md text-light-on-primary transition-opacity duration-state-change hover:opacity-90 dark:bg-dark-primary dark:text-dark-on-primary">
                  Seleccionar archivos
                  <input
                    type="file"
                    multiple
                    accept=".csv,.plain,.txt"
                    className="hidden"
                    disabled={committing}
                    onChange={(e) => {
                      if (e.target.files?.length) void addFiles(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>

              {items.length > 0 && (
                <div className="space-y-3">
                  {items.map((entry) => (
                    <div
                      key={entry.id}
                      className="surface-subtle space-y-2.5 p-3.5 text-body-sm"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="truncate font-medium text-light-on-surface dark:text-dark-on-surface">
                              {entry.file.name}
                            </p>
                            {entry.preview && (
                              <BrokerBadge
                                broker={entry.preview.broker}
                                theme={theme}
                                fullLabel
                              />
                            )}
                          </div>

                          {entry.status === "analyzing" && (
                            <p className="mt-1 flex items-center gap-1.5 text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              <span>Analizando extracto...</span>
                            </p>
                          )}

                          {entry.status === "importing" && (
                            <p className="mt-1 flex items-center gap-1.5 text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              <span>Importando al libro mayor...</span>
                            </p>
                          )}

                          {entry.status === "done" && (
                            <p className="mt-1 flex items-center gap-1.5 text-light-on-surface dark:text-dark-on-surface">
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                              <span>{entry.resultMessage}</span>
                            </p>
                          )}

                          {entry.status === "error" && (
                            <p className="mt-1 text-light-loss dark:text-dark-loss">
                              {entry.error}
                            </p>
                          )}
                        </div>

                        {entry.status !== "importing" && !committing && (
                          <button
                            type="button"
                            aria-label={`Quitar ${entry.file.name}`}
                            onClick={() => removeItem(entry.id)}
                            className="rounded-full p-1 text-light-on-surface-variant transition-colors hover:bg-light-surface-container-high hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-highest dark:hover:text-dark-on-surface"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>

                      {entry.preview && entry.status !== "done" && (
                        <>
                          <div className="grid grid-cols-3 gap-2 rounded-lg bg-light-surface-container-lowest/70 px-3 py-2 dark:bg-dark-surface-container/60">
                            <div>
                              <span className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                Nuevos
                              </span>
                              <p
                                className={`font-mono text-mono-sm tabular-nums ${deltaTone(entry.preview.new_count)}`}
                              >
                                {entry.preview.new_count}
                              </p>
                            </div>
                            <div>
                              <span className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                Duplicados
                              </span>
                              <p className="font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                                {entry.preview.duplicate_count}
                              </p>
                            </div>
                            <div>
                              <span className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                Pos. / saldos
                              </span>
                              <p className="font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                                {entry.preview.position_snapshots_count +
                                  entry.preview.cash_snapshots_count}
                              </p>
                            </div>
                          </div>

                          {entry.preview.warnings.length > 0 && (
                            <div className="flex items-start gap-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest px-2.5 py-2 text-[12px] text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
                              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span>{entry.preview.warnings[0]}</span>
                            </div>
                          )}

                          {(entry.preview.banking_activity_count > 0 ||
                            entry.preview.cross_broker_crypto_overlaps > 0) && (
                            <div className="space-y-1.5 text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              {entry.preview.banking_activity_count > 0 && (
                                <label className="flex cursor-pointer items-center gap-2">
                                  <input
                                    type="checkbox"
                                    checked={entry.includeBanking}
                                    disabled={committing}
                                    onChange={(e) =>
                                      patchItem(entry.id, { includeBanking: e.target.checked })
                                    }
                                    className="rounded-sm border-light-outline bg-light-surface text-light-primary focus:ring-light-primary dark:border-dark-outline dark:bg-dark-surface dark:text-dark-primary dark:focus:ring-dark-primary"
                                  />
                                  <span>
                                    Incluir {entry.preview.banking_activity_count} movimientos
                                    bancarios en Ahorro
                                  </span>
                                </label>
                              )}
                              {entry.preview.cross_broker_crypto_overlaps > 0 && (
                                <label className="flex cursor-pointer items-center gap-2">
                                  <input
                                    type="checkbox"
                                    checked={entry.skipOverlaps}
                                    disabled={committing}
                                    onChange={(e) =>
                                      patchItem(entry.id, { skipOverlaps: e.target.checked })
                                    }
                                    className="rounded-sm border-light-outline bg-light-surface text-light-primary focus:ring-light-primary dark:border-dark-outline dark:bg-dark-surface dark:text-dark-primary dark:focus:ring-dark-primary"
                                  />
                                  <span>
                                    Omitir {entry.preview.cross_broker_crypto_overlaps} cripto ya
                                    importadas en Revolut X
                                  </span>
                                </label>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : selectedProvider === "trading212" ? (
            <div className="space-y-3">
              <button
                type="button"
                disabled={syncT212Mut.isPending}
                onClick={() => {
                  setSelectedProvider(null);
                  setConnectSuccess(null);
                  setConnectError(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-body-sm text-light-on-surface-variant transition-colors hover:bg-light-surface-container-low hover:text-light-on-surface disabled:opacity-50 dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-dark-on-surface"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Volver a plataformas</span>
              </button>

              <div className="flex flex-wrap items-center gap-3.5 rounded-xl border border-light-outline-variant/70 bg-light-surface-container-low p-3 dark:border-dark-outline-variant dark:bg-dark-surface-container-high/40">
                <BrokerBanner
                  broker="trading212"
                  fit="cover"
                  heightClass="aspect-[320/96] w-[200px] shrink-0 rounded-lg"
                />
                <div className="min-w-0 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    API oficial · Solo lectura
                  </p>
                  <p className="text-[12px]">
                    Tus credenciales se verifican y se guardan cifradas.
                  </p>
                </div>
              </div>

              {connectSuccess ? (
                <div className="space-y-4 rounded-2xl border border-light-gain/30 bg-light-gain-container p-5 text-light-on-gain-container dark:border-dark-gain/30 dark:bg-dark-gain-container dark:text-dark-on-gain-container">
                  <div className="flex items-start gap-3">
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
                    <div className="space-y-1 text-body-sm">
                      <p className="font-title text-title-md">
                        Trading 212 conectado correctamente
                      </p>
                      <p className="opacity-90">
                        Credencial cifrada ({connectSuccess.hint ?? "solo lectura"}).{" "}
                        {connectSuccess.syncedMessage ??
                          "Ya puedes sincronizar tus operaciones y efectivo automáticamente."}
                      </p>
                    </div>
                  </div>
                  {connectError && (
                    <div className="rounded-xl border border-light-loss/30 bg-light-loss-container p-3 text-body-sm text-light-on-loss-container dark:border-dark-loss/30 dark:bg-dark-loss-container dark:text-dark-on-loss-container">
                      {connectError}
                    </div>
                  )}
                  <div className="flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      disabled={syncT212Mut.isPending}
                      onClick={() => {
                        setConnectError(null);
                        syncT212Mut.mutate();
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full bg-light-primary px-4 py-2 font-label text-label-md text-light-on-primary transition-opacity hover:opacity-90 disabled:opacity-60 dark:bg-dark-primary dark:text-dark-on-primary"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${syncT212Mut.isPending ? "animate-spin" : ""}`}
                      />
                      <span>
                        {syncT212Mut.isPending ? "Sincronizando..." : "Sincronizar ahora"}
                      </span>
                    </button>
                  </div>
                </div>
              ) : (
                <Trading212ConnectForm
                  cancelLabel="Volver"
                  onCancel={() => setSelectedProvider(null)}
                  onConnected={(hint) => {
                    setConnectSuccess({ hint });
                    void qc.invalidateQueries({ queryKey: ["connections"] });
                  }}
                />
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Elige una plataforma con integración API oficial disponible para mantener tu cartera
                actualizada sin subir archivos manualmente.
              </p>

              <button
                type="button"
                onClick={() => setSelectedProvider("trading212")}
                className="group flex w-full items-center justify-between gap-4 rounded-2xl border border-light-outline-variant bg-light-surface-container-low p-4 text-left transition-colors duration-state-change hover:border-light-primary hover:bg-light-surface-container-high dark:border-dark-outline-variant dark:bg-dark-surface-container-high/60 dark:hover:border-dark-primary dark:hover:bg-dark-surface-container-high"
              >
                <div className="flex min-w-0 items-center gap-3.5">
                  <BrokerLogoTile broker="trading212" size="lg" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                        Trading 212
                      </span>
                      <span className="rounded-full bg-light-surface-container-lowest px-2.5 py-0.5 font-label text-[11px] text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
                        API oficial · Solo lectura
                      </span>
                      {t212Connected && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-light-gain-container px-2.5 py-0.5 font-label text-[11px] text-light-on-gain-container dark:bg-dark-gain-container dark:text-dark-on-gain-container">
                          <CheckCircle2 className="h-3 w-3" />
                          Conectada
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {t212Connected
                        ? `Ya conectada (${t212Conn?.credential_hint ?? "solo lectura"}). Pulsa para actualizar la clave.`
                        : "Sincroniza operaciones, dividendos, intereses y efectivo disponible."}
                    </p>
                  </div>
                </div>
                <ChevronRight className="h-5 w-5 shrink-0 text-light-on-surface-variant transition-transform duration-state-change group-hover:translate-x-0.5 group-hover:text-light-on-surface dark:text-dark-on-surface-variant dark:group-hover:text-dark-on-surface" />
              </button>

              <p className="rounded-xl bg-light-surface-container-low/60 px-3.5 py-2.5 text-[12px] text-light-on-surface-variant dark:bg-dark-surface-container-high/30 dark:text-dark-on-surface-variant">
                De momento solo Trading 212 dispone de conexión por API. Para Trade Republic,
                Revolut, Revolut X e Interactive Brokers puedes usar la pestaña{" "}
                <button
                  type="button"
                  onClick={() => setActiveTab("upload")}
                  className="font-medium text-light-on-surface underline underline-offset-2 dark:text-dark-on-surface"
                >
                  Subir extractos
                </button>
                .
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        {!isConnectMode ? (
          <div className="mt-5 flex items-center justify-between gap-3 border-t border-light-outline-variant pt-4 dark:border-dark-outline-variant">
            <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {doneCount > 0 && readyItems.length === 0
                ? `${doneCount} ${doneCount === 1 ? "extracto importado" : "extractos importados"}.`
                : analyzingCount > 0
                  ? `Analizando ${analyzingCount} ${analyzingCount === 1 ? "archivo" : "archivos"}...`
                  : readyItems.length > 0
                    ? `${readyItems.length} ${readyItems.length === 1 ? "archivo listo" : "archivos listos"} para importar.`
                    : "Los duplicados se filtran automáticamente."}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={committing}
                onClick={handleClose}
                className="pill-btn px-4 py-2 disabled:opacity-50"
              >
                {doneCount > 0 && readyItems.length === 0 ? "Cerrar" : "Cancelar"}
              </button>
              {readyItems.length > 0 && (
                <button
                  type="button"
                  disabled={committing || analyzingCount > 0}
                  onClick={() => void handleCommitAll()}
                  className="primary-btn px-5 disabled:opacity-50"
                >
                  {committing
                    ? "Importando..."
                    : readyItems.length === 1
                      ? "Importar"
                      : `Importar todos (${readyItems.length})`}
                </button>
              )}
            </div>
          </div>
        ) : (
          !selectedProvider || connectSuccess ? (
            <div className="mt-5 flex justify-end border-t border-light-outline-variant pt-4 dark:border-dark-outline-variant">
              <button
                type="button"
                disabled={syncT212Mut.isPending}
                onClick={handleClose}
                className="pill-btn px-4 py-2 disabled:opacity-50"
              >
                {connectSuccess ? "Listo" : "Cerrar"}
              </button>
            </div>
          ) : null
        )}
      </div>
    </div>
  );
}
