import { useState, type DragEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, FileUp, Loader2, X } from "lucide-react";
import { api, type ImportPreviewResponse } from "../lib/api";
import { brokerLabel, deltaTone } from "../lib/format";

interface ImportModalProps {
  open: boolean;
  onClose: () => void;
}

export function ImportModal({ open, onClose }: ImportModalProps) {
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [includeBanking, setIncludeBanking] = useState(true);
  const [skipOverlaps, setSkipOverlaps] = useState(true);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);

  if (!open) return null;

  async function handleSelect(selected: File) {
    setFile(selected);
    setError(null);
    setDoneMsg(null);
    setPreview(null);
    setLoading(true);
    try {
      const res = await api.previewImport(selected);
      setPreview(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo analizar el archivo.");
    } finally {
      setLoading(false);
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) void handleSelect(dropped);
  }

  async function handleCommit() {
    if (!file) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.commitImport(file, { includeBanking, skipOverlaps });
      await qc.invalidateQueries();
      setDoneMsg(
        `Importación completada: ${String(res.inserted_count ?? 0)} nuevos, ` +
          `${String(res.duplicate_count ?? 0)} duplicados ignorados` +
          (Number(res.overlaps_skipped ?? 0) > 0
            ? `, ${String(res.overlaps_skipped)} duplicados entre cuentas omitidos`
            : "") +
          ".",
      );
      setPreview(null);
      setFile(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al importar el extracto.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-light-outline-variant bg-light-surface-container-lowest p-6 dark:border-dark-outline-variant dark:bg-dark-surface-container">
        <div className="mb-5 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
              Importar extracto
            </h2>
            <p className="mt-0.5 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Trade Republic, Trading 212, Revolut, Revolut X o IBKR
            </p>
          </div>
          <button
            type="button"
            aria-label="Cerrar modal"
            onClick={onClose}
            className="rounded-full p-1.5 text-light-on-surface-variant transition-colors duration-state-change hover:bg-light-surface-container-low hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-dark-on-surface"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={handleDrop}
          className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-light-outline bg-light-surface-container-low px-6 py-8 text-center transition-colors duration-state-change hover:border-light-primary dark:border-dark-outline dark:bg-dark-surface-container-high/50 dark:hover:border-dark-primary"
        >
          <FileUp className="mb-3 h-7 w-7 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
          <p className="text-body-md text-light-on-surface dark:text-dark-on-surface">
            Arrastra tu extracto aquí
          </p>
          <p className="mt-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            CSV, .plain o .txt
          </p>
          <label className="mt-3 cursor-pointer rounded-full bg-light-primary px-4 py-1.5 font-label text-label-md text-light-on-primary transition-opacity duration-state-change hover:opacity-90 dark:bg-dark-primary dark:text-dark-on-primary">
            Seleccionar archivo
            <input
              type="file"
              accept=".csv,.plain,.txt"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleSelect(f);
              }}
            />
          </label>
        </div>

        {loading && (
          <div className="mt-4 flex items-center gap-2 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Procesando extracto...</span>
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-xl border border-light-loss/30 bg-light-loss-container p-3 text-body-sm text-light-on-loss-container dark:border-dark-loss/30 dark:bg-dark-loss-container dark:text-dark-on-loss-container">
            {error}
          </div>
        )}

        {doneMsg && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-light-outline-variant bg-light-surface-container-low p-3 text-body-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-light-on-surface dark:text-dark-on-surface" />
            <span>{doneMsg}</span>
          </div>
        )}

        {preview && (
          <div className="mt-5 space-y-4">
            <div className="surface-subtle grid grid-cols-2 gap-3 p-4 text-body-sm sm:grid-cols-4">
              <div>
                <p className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Bróker
                </p>
                <p className="mt-0.5 font-medium text-light-on-surface dark:text-dark-on-surface">
                  {brokerLabel(preview.broker)}
                </p>
              </div>
              <div>
                <p className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Nuevos
                </p>
                <p
                  className={`mt-0.5 font-mono text-mono-md tabular-nums ${deltaTone(preview.new_count)}`}
                >
                  {preview.new_count}
                </p>
              </div>
              <div>
                <p className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Duplicados
                </p>
                <p className="mt-0.5 font-mono text-mono-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
                  {preview.duplicate_count}
                </p>
              </div>
              <div>
                <p className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Pos. y saldos
                </p>
                <p className="mt-0.5 font-mono text-mono-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
                  {preview.position_snapshots_count + preview.cash_snapshots_count}
                </p>
              </div>
            </div>

            {preview.cross_broker_crypto_overlaps > 0 && (
              <div className="flex items-start gap-2 rounded-xl border border-light-outline-variant bg-light-surface-container-low p-3 text-body-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                <span>
                  Detectadas{" "}
                  <strong className="font-mono tabular-nums">
                    {preview.cross_broker_crypto_overlaps}
                  </strong>{" "}
                  operaciones cripto que coinciden con movimientos ya importados de Revolut X.
                </span>
              </div>
            )}

            <div className="space-y-2 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {preview.banking_activity_count > 0 && (
                <label className="flex cursor-pointer items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={includeBanking}
                    onChange={(e) => setIncludeBanking(e.target.checked)}
                    className="rounded-sm border-light-outline bg-light-surface text-light-primary focus:ring-light-primary dark:border-dark-outline dark:bg-dark-surface dark:text-dark-primary dark:focus:ring-dark-primary"
                  />
                  <span>
                    Incluir {preview.banking_activity_count} movimientos bancarios en Ahorro
                  </span>
                </label>
              )}
              {preview.cross_broker_crypto_overlaps > 0 && (
                <label className="flex cursor-pointer items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={skipOverlaps}
                    onChange={(e) => setSkipOverlaps(e.target.checked)}
                    className="rounded-sm border-light-outline bg-light-surface text-light-primary focus:ring-light-primary dark:border-dark-outline dark:bg-dark-surface dark:text-dark-primary dark:focus:ring-dark-primary"
                  />
                  <span>Omitir duplicados entre Revolut y Revolut X</span>
                </label>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={onClose} className="pill-btn px-4 py-2">
                Cancelar
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleCommit()}
                className="primary-btn px-5"
              >
                Importar
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
