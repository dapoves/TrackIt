import { useState, type FormEvent } from "react";
import { Loader2, ShieldCheck, X } from "lucide-react";
import { api } from "../lib/api";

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
  const [apiKey, setApiKey] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [environment, setEnvironment] = useState<"live" | "demo">("live");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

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
      onClose();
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

  function handleClose() {
    if (loading) return;
    setError(null);
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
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
            disabled={loading}
            onClick={handleClose}
            className="rounded-full p-1.5 text-light-on-surface-variant transition-colors hover:bg-light-surface-container-low hover:text-light-on-surface disabled:opacity-50 dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-dark-on-surface"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mb-5 rounded-xl border border-light-outline-variant bg-light-surface-container-low p-3.5 text-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-high/50 dark:text-dark-on-surface-variant">
          <p className="mb-1.5 flex items-center gap-1.5 font-medium text-light-on-surface dark:text-dark-on-surface">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>Cómo crear una clave segura (solo lectura)</span>
          </p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>
              En Trading 212 abre <strong>Menú → Ajustes → API (Beta)</strong>.
            </li>
            <li>
              Crea una clave marcando solo <strong>Account data</strong>,{" "}
              <strong>History</strong> y <strong>Portfolio</strong> (no actives órdenes).
            </li>
            <li>Copia la <strong>API Key</strong> y la <strong>API Secret</strong> (se muestra solo una vez).</li>
          </ol>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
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
              className="mt-1.5 w-full rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3.5 py-2.5 font-mono text-body-sm text-light-on-surface outline-none focus:ring-2 focus:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface dark:focus:ring-dark-primary"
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
              className="mt-1.5 w-full rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3.5 py-2.5 font-mono text-body-sm text-light-on-surface outline-none focus:ring-2 focus:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface dark:focus:ring-dark-primary"
            />
          </label>

          <label className="block text-body-sm">
            <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Entorno
            </span>
            <select
              value={environment}
              onChange={(e) => setEnvironment(e.target.value === "demo" ? "demo" : "live")}
              className="mt-1.5 w-full rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3.5 py-2.5 text-body-sm text-light-on-surface outline-none focus:ring-2 focus:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface dark:focus:ring-dark-primary"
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
            <button
              type="button"
              disabled={loading}
              onClick={handleClose}
              className="pill-btn px-4 py-2 disabled:opacity-50"
            >
              Cancelar
            </button>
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
    </div>
  );
}
