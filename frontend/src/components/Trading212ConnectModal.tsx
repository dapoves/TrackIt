import { useState, type FormEvent } from "react";
import { Loader2, ShieldCheck, X } from "lucide-react";
import { api } from "../lib/api";
import { BrokerBanner } from "./BrokerBrand";

interface Trading212ConnectFormProps {
  onConnected: (hint: string | null) => void;
  onCancel?: () => void;
  cancelLabel?: string;
}

export function Trading212ConnectForm({
  onConnected,
  onCancel,
  cancelLabel = "Cancelar",
}: Trading212ConnectFormProps) {
  const [apiKey, setApiKey] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [environment, setEnvironment] = useState<"live" | "demo">("live");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!apiKey.trim() || !apiSecret.trim()) {
      setError("Introduce tanto la API Key como la API Secret.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.saveTrading212Credentials({
        api_key: apiKey.trim(),
        api_secret: apiSecret.trim(),
        environment,
      });
      setApiKey("");
      setApiSecret("");
      onConnected(res.credential_hint);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "No se pudo verificar la clave con Trading 212.",
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-light-outline-variant bg-light-surface-container-low p-3 text-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-high/50 dark:text-dark-on-surface-variant">
        <p className="mb-1 flex items-center gap-1.5 font-medium text-light-on-surface dark:text-dark-on-surface">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          <span>Cómo crear una clave segura (solo lectura)</span>
        </p>
        <ol className="list-decimal space-y-0.5 pl-5 text-[12px] leading-relaxed">
          <li>
            En Trading 212 abre <strong>Menú → Ajustes → API (Beta)</strong>.
          </li>
          <li>
            Crea una clave marcando solo <strong>Account data</strong>,{" "}
            <strong>History</strong> y <strong>Portfolio</strong> (no actives órdenes).
          </li>
          <li>
            Copia la <strong>API Key</strong> y la <strong>API Secret</strong> (se muestra solo una vez).
          </li>
        </ol>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-body-sm">
            <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
              API Key
            </span>
            <input
              type="text"
              autoComplete="off"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Pega tu API Key"
              className="mt-1 w-full rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3 py-2 font-mono text-body-sm text-light-on-surface outline-none focus:ring-2 focus:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface dark:focus:ring-dark-primary"
            />
          </label>

          <label className="block text-body-sm">
            <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
              API Secret
            </span>
            <input
              type="password"
              autoComplete="off"
              value={apiSecret}
              onChange={(e) => setApiSecret(e.target.value)}
              placeholder="Pega tu API Secret"
              className="mt-1 w-full rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3 py-2 font-mono text-body-sm text-light-on-surface outline-none focus:ring-2 focus:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface dark:focus:ring-dark-primary"
            />
          </label>
        </div>

        <label className="block text-body-sm">
          <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Entorno
          </span>
          <select
            value={environment}
            onChange={(e) => setEnvironment(e.target.value === "demo" ? "demo" : "live")}
            className="mt-1 w-full rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3 py-2 text-body-sm text-light-on-surface outline-none focus:ring-2 focus:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface dark:focus:ring-dark-primary"
          >
            <option value="live">Cuenta real (Live)</option>
            <option value="demo">Cuenta práctica (Demo)</option>
          </select>
        </label>

        {error && (
          <div className="rounded-xl border border-light-loss/30 bg-light-loss-container p-3 text-body-sm text-light-on-loss-container dark:border-dark-loss/30 dark:bg-dark-loss-container dark:text-dark-on-loss-container">
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          {onCancel && (
            <button
              type="button"
              disabled={loading}
              onClick={onCancel}
              className="pill-btn px-4 py-2 disabled:opacity-50"
            >
              {cancelLabel}
            </button>
          )}
          <button
            type="submit"
            disabled={loading}
            className="primary-btn px-5 disabled:opacity-50"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Verificando...</span>
              </>
            ) : (
              <span>Probar y guardar</span>
            )}
          </button>
        </div>
      </form>
    </div>
  );
}

interface Trading212ConnectModalProps {
  open: boolean;
  onClose: () => void;
  onConnected: (hint: string | null) => void;
}

export function Trading212ConnectModal({
  open,
  onClose,
  onConnected,
}: Trading212ConnectModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Conectar API de Trading 212"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-light-outline-variant bg-light-surface-container-lowest p-6 dark:border-dark-outline-variant dark:bg-dark-surface-container">
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
              Conectar API de Trading 212
            </h2>
            <p className="mt-0.5 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Sincronización oficial de solo lectura. Tus claves se guardan cifradas.
            </p>
          </div>
          <button
            type="button"
            aria-label="Cerrar modal"
            onClick={onClose}
            className="rounded-full p-1.5 text-light-on-surface-variant transition-colors hover:bg-light-surface-container-low hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-dark-on-surface"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-3.5 rounded-xl border border-light-outline-variant/70 bg-light-surface-container-low p-3 dark:border-dark-outline-variant dark:bg-dark-surface-container-high/40">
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

        <Trading212ConnectForm
          onCancel={onClose}
          onConnected={(hint) => {
            onConnected(hint);
            onClose();
          }}
        />
      </div>
    </div>
  );
}
