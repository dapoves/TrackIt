import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { ConnectionsPanel } from "../components/ConnectionsPanel";
import { SortableTh, type SortDir } from "../components/SortableTh";
import { api, type PreferencesResponse } from "../lib/api";
import { brokerLabel, formatShortDate } from "../lib/format";

type BatchSortKey =
  | "created_at"
  | "broker"
  | "source_filename"
  | "inserted_count"
  | "skipped_count"
  | "snapshot_count";

interface AjustesPageProps {
  prefs: PreferencesResponse;
  onSavePrefs: (patch: Partial<PreferencesResponse>) => Promise<void>;
  isAdmin?: boolean;
  legacyUnclaimedCount?: number;
  onClaimedLegacy?: () => Promise<void>;
  onOpenImport?: (broker?: string | null, recommendedFromDate?: string | null) => void;
}

export function AjustesPage({
  prefs,
  onSavePrefs,
  isAdmin = false,
  legacyUnclaimedCount = 0,
  onClaimedLegacy,
  onOpenImport,
}: AjustesPageProps) {
  const qc = useQueryClient();
  const [syncDone, setSyncDone] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<BatchSortKey>("created_at");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteNote, setInviteNote] = useState("");
  const [inviteMaxUses, setInviteMaxUses] = useState(1);
  const [inviteDays, setInviteDays] = useState(30);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [claimDone, setClaimDone] = useState<string | null>(null);

  const importsQ = useQuery({
    queryKey: ["imports"],
    queryFn: api.listImports,
  });

  const invitesQ = useQuery({
    queryKey: ["invites"],
    queryFn: api.listInvites,
    enabled: isAdmin,
  });

  const createInviteMut = useMutation({
    mutationFn: () =>
      api.createInvite({
        email: inviteEmail.trim() || null,
        note: inviteNote.trim() || null,
        max_uses: inviteMaxUses,
        expires_in_days: inviteDays || null,
      }),
    onSuccess: (created) => {
      setInviteEmail("");
      setInviteNote("");
      void qc.invalidateQueries({ queryKey: ["invites"] });
      void navigator.clipboard?.writeText(created.code).then(() => {
        setCopiedCode(created.code);
        setTimeout(() => setCopiedCode(null), 2500);
      });
    },
  });

  const revokeInviteMut = useMutation({
    mutationFn: (id: string) => api.revokeInvite(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["invites"] });
    },
  });

  const claimLegacyMut = useMutation({
    mutationFn: api.claimLegacyData,
    onSuccess: async () => {
      setClaimDone("Datos locales vinculados a tu cuenta correctamente.");
      await qc.invalidateQueries();
      if (onClaimedLegacy) await onClaimedLegacy();
    },
  });

  function onSort(key: BatchSortKey) {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir(key === "broker" || key === "source_filename" ? "asc" : "desc");
    }
  }

  const sortedBatches = useMemo(() => {
    const list = importsQ.data ?? [];
    const mult = sortDir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortKey === "created_at") return a.created_at.localeCompare(b.created_at) * mult;
      if (sortKey === "broker") {
        return brokerLabel(a.broker).localeCompare(brokerLabel(b.broker), "es") * mult;
      }
      if (sortKey === "source_filename") {
        return a.source_filename.localeCompare(b.source_filename, "es") * mult;
      }
      return (a[sortKey] - b[sortKey]) * mult;
    });
  }, [importsQ.data, sortKey, sortDir]);

  const deleteMut = useMutation({
    mutationFn: (id: string) => api.deleteImport(id),
    onSuccess: () => {
      void qc.invalidateQueries();
    },
  });

  const syncMut = useMutation({
    mutationFn: () => api.syncMarketData(prefs.base_currency),
    onSuccess: () => {
      setSyncDone("Precios, divisas e índices actualizados correctamente.");
      void qc.invalidateQueries();
    },
  });

  return (
    <div className="flex flex-col gap-6">
      <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
        Ajustes
      </h1>

      <ConnectionsPanel
        onOpenImport={(broker, fromDate) => onOpenImport?.(broker, fromDate)}
      />

      {/* Preferences & Sync */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="surface-card flex flex-col gap-4 p-6">
          <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Preferencias
          </h2>

          <label className="block text-body-sm">
            <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Divisa base
            </span>
            <select
              value={prefs.base_currency}
              onChange={(e) => void onSavePrefs({ base_currency: e.target.value })}
              className="mt-1.5 w-full rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3.5 py-2.5 text-body-md text-light-on-surface outline-none focus:ring-2 focus:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface dark:focus:ring-dark-primary"
            >
              <option value="EUR">EUR (€)</option>
              <option value="USD">USD ($)</option>
              <option value="GBP">GBP (£)</option>
            </select>
          </label>

          <label className="block text-body-sm">
            <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Índice de referencia
            </span>
            <select
              value={prefs.default_benchmark}
              onChange={(e) => void onSavePrefs({ default_benchmark: e.target.value })}
              className="mt-1.5 w-full rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3.5 py-2.5 text-body-md text-light-on-surface outline-none focus:ring-2 focus:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface dark:focus:ring-dark-primary"
            >
              <option value="">Sin comparar</option>
              <option value="^GSPC">S&amp;P 500</option>
              <option value="^NDX">NASDAQ 100</option>
              <option value="URTH">MSCI World</option>
              <option value="BTC-USD">Bitcoin</option>
            </select>
          </label>
        </div>

        <div className="surface-card flex flex-col justify-between p-6">
          <div>
            <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Datos de mercado
            </h2>
            <p className="mt-1.5 text-body-sm leading-relaxed text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Actualiza precios, divisas e índices de referencia.
            </p>
          </div>

          <div className="mt-5 space-y-2.5">
            <button
              type="button"
              disabled={syncMut.isPending}
              onClick={() => {
                setSyncDone(null);
                syncMut.mutate();
              }}
              className="primary-btn px-5"
            >
              {syncMut.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
              Actualizar datos
            </button>
            {syncDone && (
              <p className="flex items-center gap-1.5 text-body-sm text-light-on-surface dark:text-dark-on-surface">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                {syncDone}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Beta legacy data claim banner (admin only) */}
      {isAdmin && legacyUnclaimedCount > 0 && (
        <div className="surface-card flex flex-col gap-3 p-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Vincular datos previos ({legacyUnclaimedCount})
            </h2>
            <p className="mt-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Pasa a tu cuenta las carteras, reglas y claves creadas antes del acceso multiusuario.
            </p>
            {claimDone && (
              <p className="mt-1.5 flex items-center gap-1.5 text-body-sm text-light-on-surface dark:text-dark-on-surface">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                {claimDone}
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={claimLegacyMut.isPending}
            onClick={() => claimLegacyMut.mutate()}
            className="primary-btn shrink-0 px-5"
          >
            {claimLegacyMut.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Vincular a mi cuenta
          </button>
        </div>
      )}

      {/* Beta Invites (Admin only) */}
      {isAdmin && (
        <div className="surface-card overflow-hidden">
          <div className="flex items-center gap-2 border-b border-light-outline-variant px-6 py-4 dark:border-dark-outline-variant">
            <KeyRound className="h-4 w-4 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
            <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Invitaciones
            </h2>
          </div>

          <div className="border-b border-light-outline-variant p-6 dark:border-dark-outline-variant">
            <div className="grid items-end gap-3 md:grid-cols-12">
              <label className="block text-body-sm md:col-span-4">
                <span className="mb-1 block text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Email (opcional)
                </span>
                <input
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="usuario@email.com"
                  className="w-full rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3.5 py-2 text-body-sm text-light-on-surface outline-none focus:ring-2 focus:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                />
              </label>
              <label className="block text-body-sm md:col-span-3">
                <span className="mb-1 block text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Nota (opcional)
                </span>
                <input
                  type="text"
                  value={inviteNote}
                  onChange={(e) => setInviteNote(e.target.value)}
                  placeholder="Nombre o grupo"
                  className="w-full rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3.5 py-2 text-body-sm text-light-on-surface outline-none focus:ring-2 focus:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                />
              </label>
              <label className="block text-body-sm md:col-span-1">
                <span className="mb-1 block text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Usos
                </span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={inviteMaxUses}
                  onChange={(e) => setInviteMaxUses(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3 py-2 font-mono text-body-sm text-light-on-surface outline-none focus:ring-2 focus:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                />
              </label>
              <label className="block text-body-sm md:col-span-1">
                <span className="mb-1 block text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Días
                </span>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={inviteDays}
                  onChange={(e) => setInviteDays(Math.max(1, Number(e.target.value) || 30))}
                  className="w-full rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3 py-2 font-mono text-body-sm text-light-on-surface outline-none focus:ring-2 focus:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                />
              </label>
              <button
                type="button"
                disabled={createInviteMut.isPending}
                onClick={() => createInviteMut.mutate()}
                className="primary-btn md:col-span-3"
              >
                {createInviteMut.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                Generar código
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-light-outline-variant bg-light-surface-container-low/60 dark:border-dark-outline-variant dark:bg-dark-surface-container-high/40">
                  <th className="py-3 pl-6 pr-3 font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Código
                  </th>
                  <th className="px-3 py-3 font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Destino / Nota
                  </th>
                  <th className="px-3 py-3 text-right font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Usos
                  </th>
                  <th className="px-3 py-3 font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Estado
                  </th>
                  <th className="px-6 py-3 text-right font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Acción
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {(invitesQ.data?.invites ?? []).length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-6 py-6 text-center text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    >
                      Aún no has creado códigos de invitación.
                    </td>
                  </tr>
                ) : (
                  (invitesQ.data?.invites ?? []).map((inv) => {
                    const expired =
                      inv.expires_at != null && new Date(inv.expires_at) < new Date();
                    const exhausted = inv.uses_count >= inv.max_uses;
                    const active = inv.is_active && !expired && !exhausted;
                    return (
                      <tr key={inv.id}>
                        <td className="py-3 pl-6 pr-3">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                              {inv.code}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(inv.code);
                                setCopiedCode(inv.code);
                                setTimeout(() => setCopiedCode(null), 2000);
                              }}
                              aria-label={`Copiar ${inv.code}`}
                              className="rounded p-1 text-light-on-surface-variant hover:bg-light-surface-container-low hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-dark-on-surface"
                            >
                              {copiedCode === inv.code ? (
                                <CheckCircle2 className="h-3.5 w-3.5" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {[inv.email, inv.note].filter(Boolean).join(" · ") || "Abierto"}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                          {inv.uses_count}/{inv.max_uses}
                        </td>
                        <td className="px-3 py-3">
                          <span className="broker-badge">
                            {active
                              ? "Activa"
                              : !inv.is_active
                                ? "Revocada"
                                : exhausted
                                  ? "Agotada"
                                  : "Expirada"}
                          </span>
                        </td>
                        <td className="px-6 py-3 text-right">
                          {inv.is_active && (
                            <button
                              type="button"
                              disabled={revokeInviteMut.isPending}
                              onClick={() => revokeInviteMut.mutate(inv.id)}
                              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-body-sm font-medium text-light-on-surface-variant transition-colors duration-state-change hover:bg-light-loss-container hover:text-light-on-loss-container dark:text-dark-on-surface-variant dark:hover:bg-dark-loss-container dark:hover:text-dark-on-loss-container"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Revocar
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
                {sortedBatches.length === 0 && !importsQ.isLoading && (
                <tr>
                  <td
                    colSpan={7}
                    className="px-6 py-8 text-center text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                  >
                    Aún no has importado ningún extracto.
                  </td>
                </tr>
              )}
            </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Import History */}
      <div className="surface-card overflow-hidden">
        <div className="border-b border-light-outline-variant px-6 py-4 dark:border-dark-outline-variant">
          <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Extractos importados
          </h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-light-outline-variant bg-light-surface-container-low/60 dark:border-dark-outline-variant dark:bg-dark-surface-container-high/40">
                <SortableTh label="Fecha" sortKey="created_at" activeKey={sortKey} direction={sortDir} onSort={onSort} className="pl-6" />
                <SortableTh label="Bróker" sortKey="broker" activeKey={sortKey} direction={sortDir} onSort={onSort} />
                <SortableTh label="Archivo" sortKey="source_filename" activeKey={sortKey} direction={sortDir} onSort={onSort} />
                <SortableTh label="Nuevos" sortKey="inserted_count" activeKey={sortKey} direction={sortDir} onSort={onSort} align="right" />
                <SortableTh label="Omitidos" sortKey="skipped_count" activeKey={sortKey} direction={sortDir} onSort={onSort} align="right" />
                <SortableTh label="Snapshots" sortKey="snapshot_count" activeKey={sortKey} direction={sortDir} onSort={onSort} align="right" />
                <th className="px-6 py-3 text-right font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Acción
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
              {sortedBatches.map((b) => (
                <tr
                  key={b.id}
                  className="transition-colors duration-state-change hover:bg-light-surface-container-low/70 dark:hover:bg-dark-surface-container-high/50"
                >
                  <td className="px-6 py-3 font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {formatShortDate(b.created_at)}
                  </td>
                  <td className="px-3 py-3 text-body-md text-light-on-surface dark:text-dark-on-surface">
                    {brokerLabel(b.broker)}
                  </td>
                  <td className="max-w-[200px] truncate px-3 py-3 font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {b.source_filename}
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                    {b.inserted_count}
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {b.skipped_count}
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {b.snapshot_count}
                  </td>
                  <td className="px-6 py-3 text-right">
                    <button
                      type="button"
                      disabled={deleteMut.isPending}
                      onClick={() => {
                        if (window.confirm(`¿Deshacer el lote "${b.source_filename}"?`)) {
                          deleteMut.mutate(b.id);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-body-sm font-medium text-light-on-surface-variant transition-colors duration-state-change hover:bg-light-loss-container hover:text-light-on-loss-container dark:text-dark-on-surface-variant dark:hover:bg-dark-loss-container dark:hover:text-dark-on-loss-container"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Deshacer
                    </button>
                  </td>
                </tr>
              ))}
              {sortedBatches.length === 0 && !importsQ.isLoading && (
                <tr>
                  <td
                    colSpan={7}
                    className="px-6 py-8 text-center text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                  >
                    Aún no has importado ningún extracto.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
