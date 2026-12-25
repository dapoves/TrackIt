import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Copy,
  Download,
  Loader2,
  Plus,
  Send,
  Trash2,
} from "lucide-react";
import { DotMatrixIcon } from "../components/DotMatrixIcon";
import { api, type MCPTokenCreated } from "../lib/api";
import { formatShortDate } from "../lib/format";

type CopilotTab = "chat" | "keys" | "mcp" | "export";

const STARTER_PROMPTS = [
  "Hazme un resumen de mi cartera y dime si voy ganando frente a no haber invertido.",
  "¿Dónde tengo más concentración y exposición a divisas?",
  "¿Cuál ha sido mi resultado fiscal FIFO en 2026?",
  "Analiza mi tasa de ahorro y en qué categorías gasto más.",
];

const MCP_TOOLS = [
  { name: "get_portfolio_overview", desc: "Patrimonio total, efectivo, XIRR y P&L" },
  { name: "get_positions", desc: "Posiciones abiertas y cerradas (FIFO o Medio)" },
  { name: "get_position_detail", desc: "Lotes FIFO y movimientos de un activo" },
  { name: "get_realized_sales", desc: "Ventas realizadas por ejercicio fiscal" },
  { name: "get_income_and_fees", desc: "Dividendos, intereses, impuestos y comisiones" },
  { name: "get_diversification", desc: "Pesos por clase, bróker, divisa y top 15" },
  { name: "get_savings_summary", desc: "Ingresos, gastos y tasa de ahorro" },
  { name: "get_reconciliation", desc: "Cuadre frente a snapshots oficiales" },
  { name: "export_portfolio_context", desc: "Snapshot Markdown o JSON completo" },
];

interface CopilotoPageProps {
  baseCurrency?: string;
}

export function CopilotoPage({ baseCurrency = "EUR" }: CopilotoPageProps) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<CopilotTab>("chat");

  // Chat state
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [newProvider, setNewProvider] = useState("gemini");
  const [chatError, setChatError] = useState<string | null>(null);

  // BYOK Key state
  const [keyProvider, setKeyProvider] = useState("gemini");
  const [keyInput, setKeyInput] = useState("");
  const [modelInput, setModelInput] = useState("");
  const [baseUrlInput, setBaseUrlInput] = useState("");
  const [keyFeedback, setKeyFeedback] = useState<string | null>(null);

  // MCP state
  const [tokenName, setTokenName] = useState("Claude Desktop");
  const [createdToken, setCreatedToken] = useState<MCPTokenCreated | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Export state
  const [exportFormat, setExportFormat] = useState<"markdown" | "json">("markdown");
  const [exportPreview, setExportPreview] = useState<string | null>(null);

  const providersQ = useQuery({
    queryKey: ["ai-providers"],
    queryFn: api.getAIProviders,
  });
  const keysQ = useQuery({
    queryKey: ["ai-keys"],
    queryFn: api.listAIKeys,
  });
  const convsQ = useQuery({
    queryKey: ["ai-conversations"],
    queryFn: api.listAIConversations,
  });
  const convDetailQ = useQuery({
    queryKey: ["ai-conversation", activeConvId],
    queryFn: () => api.getAIConversation(activeConvId!),
    enabled: Boolean(activeConvId),
  });
  const tokensQ = useQuery({
    queryKey: ["mcp-tokens"],
    queryFn: api.listMCPTokens,
  });

  const providers = providersQ.data?.providers ?? [];
  const configuredKeys = keysQ.data?.keys ?? [];
  const hasAnyKey = configuredKeys.length > 0;
  const activeKeyProviderSet = useMemo(
    () => new Set(configuredKeys.filter((k) => k.is_active).map((k) => k.provider)),
    [configuredKeys],
  );
  const selectedKeyCatalog = providers.find((p) => p.id === keyProvider);

  const createConvMut = useMutation({
    mutationFn: async (provider: string) => {
      const cfg = configuredKeys.find((k) => k.provider === provider);
      const cat = providers.find((p) => p.id === provider);
      return api.createAIConversation({
        title: "Nueva conversación",
        provider,
        model: cfg?.default_model ?? cat?.default_model,
      });
    },
    onSuccess: async (conv) => {
      setActiveConvId(conv.id);
      setChatError(null);
      await qc.invalidateQueries({ queryKey: ["ai-conversations"] });
    },
    onError: (err) => setChatError(err instanceof Error ? err.message : "Error creando chat."),
  });

  const deleteConvMut = useMutation({
    mutationFn: (id: string) => api.deleteAIConversation(id),
    onSuccess: async (_, id) => {
      if (activeConvId === id) setActiveConvId(null);
      await qc.invalidateQueries({ queryKey: ["ai-conversations"] });
    },
  });

  const sendMsgMut = useMutation({
    mutationFn: async (text: string) => {
      let targetId = activeConvId;
      if (!targetId) {
        const chosenProvider = activeKeyProviderSet.has(newProvider)
          ? newProvider
          : configuredKeys[0]?.provider ?? newProvider;
        const created = await createConvMut.mutateAsync(chosenProvider);
        targetId = created.id;
      }
      const res = await api.sendAIMessage(targetId, text);
      return { targetId, res };
    },
    onSuccess: async ({ targetId }) => {
      setDraft("");
      setChatError(null);
      setActiveConvId(targetId);
      await qc.invalidateQueries({ queryKey: ["ai-conversations"] });
      await qc.invalidateQueries({ queryKey: ["ai-conversation", targetId] });
    },
    onError: (err) =>
      setChatError(err instanceof Error ? err.message : "No se pudo obtener respuesta de la IA."),
  });

  const saveKeyMut = useMutation({
    mutationFn: () =>
      api.saveAIKey({
        provider: keyProvider,
        api_key: keyInput.trim(),
        default_model: modelInput.trim() || selectedKeyCatalog?.default_model,
        base_url: keyProvider === "openai" && baseUrlInput.trim() ? baseUrlInput.trim() : null,
      }),
    onSuccess: async () => {
      setKeyInput("");
      setKeyFeedback("Clave cifrada y guardada correctamente.");
      await qc.invalidateQueries({ queryKey: ["ai-keys"] });
    },
    onError: (err) =>
      setKeyFeedback(err instanceof Error ? err.message : "Error guardando la clave."),
  });

  const deleteKeyMut = useMutation({
    mutationFn: (provider: string) => api.deleteAIKey(provider),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["ai-keys"] });
    },
  });

  const createTokenMut = useMutation({
    mutationFn: () => api.createMCPToken(tokenName.trim() || "Cliente MCP"),
    onSuccess: async (res) => {
      setCreatedToken(res);
      setTokenName("");
      await qc.invalidateQueries({ queryKey: ["mcp-tokens"] });
    },
  });

  const revokeTokenMut = useMutation({
    mutationFn: (id: string) => api.revokeMCPToken(id),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["mcp-tokens"] });
    },
  });

  const exportMut = useMutation({
    mutationFn: (fmt: "markdown" | "json") => api.exportAIContext(fmt, baseCurrency),
    onSuccess: (res) => {
      if (res.format === "markdown") {
        setExportPreview(res.markdown ?? "");
      } else {
        setExportPreview(JSON.stringify(res.data ?? {}, null, 2));
      }
    },
  });

  async function copyText(text: string, id: string) {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1800);
  }

  function downloadExport() {
    if (!exportPreview) return;
    const ext = exportFormat === "markdown" ? "md" : "json";
    const mime = exportFormat === "markdown" ? "text/markdown" : "application/json";
    const blob = new Blob([exportPreview], { type: `${mime};charset=utf-8;` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `trackit_context_${new Date().toISOString().slice(0, 10)}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        trackit: {
          url: `${window.location.origin.replace(":5173", ":8000")}/api/v1/mcp`,
          headers: {
            Authorization: `Bearer ${createdToken?.token ?? "tk_mcp_TU_TOKEN"}`,
          },
        },
      },
    },
    null,
    2,
  );

  const messages = convDetailQ.data?.messages ?? [];

  return (
    <div className="flex flex-col gap-6">
      {/* Header + Segmented Tabs */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
              Copiloto IA
            </h1>
            <span className="broker-badge">
              {hasAnyKey ? `${configuredKeys.length} BYOK` : "Sin clave"}
            </span>
          </div>
          <p className="mt-1 text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Usa tus propias API keys (BYOK), conecta Claude o Gemini vía MCP o exporta tu cartera.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Secciones de Copiloto IA"
          className="inline-flex w-fit flex-wrap items-center gap-1 rounded-full bg-light-surface-container-low p-1 dark:bg-dark-surface-container-high"
        >
          {(
            [
              { id: "chat", label: "Chat" },
              { id: "keys", label: "Claves API" },
              { id: "mcp", label: "Servidor MCP" },
              { id: "export", label: "Exportar" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={tab === t.id ? "pill-btn-active" : "pill-btn"}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB: CHAT (BYOK) */}
      {tab === "chat" && (
        <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
          {/* Conversations Rail */}
          <aside className="surface-card flex flex-col gap-3 p-4">
            <div className="flex items-center gap-2">
              <select
                value={newProvider}
                onChange={(e) => setNewProvider(e.target.value)}
                aria-label="Proveedor para nuevo chat"
                className="control-pill-elevated min-w-0 flex-1"
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.id === "gemini" ? "Gemini" : p.id === "anthropic" ? "Claude" : "OpenAI"}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => createConvMut.mutate(newProvider)}
                disabled={createConvMut.isPending}
                aria-label="Nueva conversación"
                className="primary-btn px-3 py-2"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>

            <div className="flex max-h-[420px] flex-col gap-1 overflow-y-auto">
              {(convsQ.data?.conversations ?? []).map((conv) => {
                const active = activeConvId === conv.id;
                return (
                  <div
                    key={conv.id}
                    className={`group flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-left transition-colors duration-state-change ${
                      active
                        ? "bg-light-surface-container-high text-light-on-surface dark:bg-dark-surface-container-highest dark:text-dark-on-surface"
                        : "text-light-on-surface-variant hover:bg-light-surface-container-low dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveConvId(conv.id);
                        setChatError(null);
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate text-label-lg">{conv.title}</p>
                      <p className="mt-0.5 font-mono text-mono-sm opacity-70">{conv.provider}</p>
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteConvMut.mutate(conv.id)}
                      aria-label="Eliminar conversación"
                      className="shrink-0 rounded-lg p-1 opacity-0 transition-opacity hover:bg-light-loss-container hover:text-light-loss group-hover:opacity-100 dark:hover:bg-dark-loss-container dark:hover:text-dark-loss"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}

              {(convsQ.data?.conversations ?? []).length === 0 && (
                <p className="px-2 py-6 text-center text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Aún no hay conversaciones.
                </p>
              )}
            </div>
          </aside>

          {/* Chat Surface */}
          <section className="surface-card flex min-h-[520px] flex-col justify-between p-5">
            {!hasAnyKey && (
              <div className="surface-subtle mb-4 flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex items-center gap-3">
                  <DotMatrixIcon
                    variant="key"
                    className="h-5 w-5 shrink-0 text-light-on-surface dark:text-dark-on-surface"
                  />
                  <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Configura primero una API key de Gemini, Claude u OpenAI para chatear aquí, o
                    usa <strong className="text-light-on-surface dark:text-dark-on-surface">Exportar</strong> /{" "}
                    <strong className="text-light-on-surface dark:text-dark-on-surface">MCP</strong>.
                  </p>
                </div>
                <button type="button" onClick={() => setTab("keys")} className="primary-btn">
                  Configurar clave
                </button>
              </div>
            )}

            <div className="flex-1 space-y-4 overflow-y-auto pr-1">
              {messages.length === 0 && !sendMsgMut.isPending ? (
                <div className="flex h-full flex-col items-center justify-center py-8 text-center">
                  <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-light-surface-container-low text-light-on-surface dark:bg-dark-surface-container-high dark:text-dark-on-surface">
                    <DotMatrixIcon variant="bot" className="h-6 w-6" />
                  </div>
                  <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    Pregunta cualquier cosa sobre tu cartera
                  </h2>
                  <p className="mt-1 max-w-md text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    El copiloto consulta tus posiciones reales, lotes FIFO, divisas, ahorro y
                    dividendos mediante herramientas de solo lectura.
                  </p>

                  <div className="mt-6 grid w-full max-w-xl gap-2 sm:grid-cols-2">
                    {STARTER_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => setDraft(prompt)}
                        className="surface-subtle p-3 text-left text-body-sm text-light-on-surface transition-colors duration-state-change hover:bg-light-surface-container-high dark:text-dark-on-surface dark:hover:bg-dark-surface-container-highest"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg) => {
                  const isUser = msg.role === "user";
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}
                    >
                      <div
                        className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-body-md ${
                          isUser
                            ? "bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
                            : "surface-subtle text-light-on-surface dark:text-dark-on-surface"
                        }`}
                      >
                        {msg.content}
                      </div>
                      {!isUser && msg.tool_calls_log?.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {msg.tool_calls_log.map((tc, i) => (
                            <span key={i} className="broker-badge">
                              {tc.tool}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )}

              {sendMsgMut.isPending && (
                <div className="flex items-center gap-2 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Consultando cartera y generando respuesta...</span>
                </div>
              )}

              {chatError && (
                <div className="rounded-xl bg-light-loss-container p-3 text-body-sm text-light-on-loss-container dark:bg-dark-loss-container dark:text-dark-on-loss-container">
                  {chatError}
                </div>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!draft.trim() || sendMsgMut.isPending || !hasAnyKey) return;
                sendMsgMut.mutate(draft.trim());
              }}
              className="mt-4 flex items-center gap-2 border-t border-light-outline-variant pt-4 dark:border-dark-outline-variant"
            >
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={
                  hasAnyKey
                    ? "Escribe tu pregunta sobre inversiones, ahorro o impuestos..."
                    : "Añade una clave API en la pestaña Claves API para empezar"
                }
                disabled={!hasAnyKey || sendMsgMut.isPending}
                className="control-pill-elevated flex-1 disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={!draft.trim() || !hasAnyKey || sendMsgMut.isPending}
                aria-label="Enviar mensaje"
                className="primary-btn px-4 py-2"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </section>
        </div>
      )}

      {/* TAB: BYOK API KEYS */}
      {tab === "keys" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="surface-card space-y-4 p-6">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-light-surface-container-low text-light-on-surface dark:bg-dark-surface-container-high dark:text-dark-on-surface">
                <DotMatrixIcon variant="key" className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  Añadir o actualizar clave (BYOK)
                </h2>
                <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Se guarda cifrada con Fernet en Supabase. Nunca se devuelve en texto plano.
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <label className="block text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Proveedor
                <select
                  value={keyProvider}
                  onChange={(e) => {
                    setKeyProvider(e.target.value);
                    setModelInput("");
                    setKeyFeedback(null);
                  }}
                  className="control-pill-elevated mt-1.5 w-full"
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                API Key
                <input
                  type="password"
                  value={keyInput}
                  onChange={(e) => setKeyInput(e.target.value)}
                  placeholder="Pega tu clave aquí..."
                  className="control-pill-elevated mt-1.5 w-full font-mono"
                />
              </label>

              <label className="block text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Modelo por defecto
                <input
                  type="text"
                  list="trackit-model-options"
                  value={modelInput}
                  onChange={(e) => setModelInput(e.target.value)}
                  placeholder={selectedKeyCatalog?.default_model ?? "modelo"}
                  className="control-pill-elevated mt-1.5 w-full font-mono"
                />
                <datalist id="trackit-model-options">
                  {(selectedKeyCatalog?.models ?? []).map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </label>

              {keyProvider === "openai" && (
                <label className="block text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Base URL (opcional para compatibles)
                  <input
                    type="text"
                    value={baseUrlInput}
                    onChange={(e) => setBaseUrlInput(e.target.value)}
                    placeholder="https://api.openai.com/v1"
                    className="control-pill-elevated mt-1.5 w-full font-mono"
                  />
                </label>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                disabled={keyInput.trim().length < 8 || saveKeyMut.isPending}
                onClick={() => saveKeyMut.mutate()}
                className="primary-btn"
              >
                {saveKeyMut.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                Guardar clave cifrada
              </button>
              {keyFeedback && (
                <p className="text-body-sm text-light-gain dark:text-dark-gain">{keyFeedback}</p>
              )}
            </div>
          </section>

          <section className="surface-card space-y-3 p-6">
            <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Claves configuradas
            </h2>

            {configuredKeys.length === 0 ? (
              <p className="surface-subtle p-6 text-center text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Todavía no has guardado ninguna clave BYOK.
              </p>
            ) : (
              <div className="space-y-2">
                {configuredKeys.map((k) => (
                  <div
                    key={k.provider}
                    className="surface-subtle flex items-center justify-between gap-3 p-4"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="font-title text-title-md capitalize text-light-on-surface dark:text-dark-on-surface">
                          {k.provider}
                        </p>
                        <span className="broker-badge">{k.key_hint}</span>
                      </div>
                      <p className="mt-1 truncate font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {k.default_model}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteKeyMut.mutate(k.provider)}
                      className="pill-btn hover:text-light-loss dark:hover:text-dark-loss"
                    >
                      Eliminar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB: REMOTE MCP SERVER */}
      {tab === "mcp" && (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="surface-card space-y-4 p-6">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-light-surface-container-low text-light-on-surface dark:bg-dark-surface-container-high dark:text-dark-on-surface">
                  <DotMatrixIcon variant="link" className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    Tokens personales MCP
                  </h2>
                  <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Almacenados solo como hash SHA-256. Revocables al instante.
                  </p>
                </div>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={tokenName}
                  onChange={(e) => setTokenName(e.target.value)}
                  placeholder="Nombre del cliente (p. ej. Claude Desktop)"
                  className="control-pill-elevated flex-1"
                />
                <button
                  type="button"
                  disabled={createTokenMut.isPending}
                  onClick={() => createTokenMut.mutate()}
                  className="primary-btn shrink-0"
                >
                  Generar
                </button>
              </div>

              {createdToken && (
                <div className="surface-subtle space-y-2 p-4">
                  <p className="text-label-md text-light-gain dark:text-dark-gain">
                    Copia este token ahora — no se volverá a mostrar:
                  </p>
                  <div className="flex items-center gap-2">
                    <code className="min-w-0 flex-1 truncate font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                      {createdToken.token}
                    </code>
                    <button
                      type="button"
                      onClick={() => void copyText(createdToken.token, "tok")}
                      className="pill-btn inline-flex items-center gap-1"
                    >
                      {copiedId === "tok" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedId === "tok" ? "Copiado" : "Copiar"}
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                {(tokensQ.data?.tokens ?? []).map((tok) => (
                  <div
                    key={tok.id}
                    className="surface-subtle flex items-center justify-between gap-3 px-4 py-3 text-body-sm"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-light-on-surface dark:text-dark-on-surface">
                        {tok.name}
                      </p>
                      <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {tok.token_hint} · {formatShortDate(tok.created_at)}
                      </p>
                    </div>
                    {tok.is_revoked ? (
                      <span className="broker-badge opacity-60">Revocado</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => revokeTokenMut.mutate(tok.id)}
                        className="pill-btn hover:text-light-loss dark:hover:text-dark-loss"
                      >
                        Revocar
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </section>

            <section className="surface-card space-y-4 p-6">
              <div className="flex items-center justify-between">
                <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  Configuración para Claude / Gemini
                </h2>
                <button
                  type="button"
                  onClick={() => void copyText(mcpSnippet, "cfg")}
                  className="pill-btn inline-flex items-center gap-1.5"
                >
                  {copiedId === "cfg" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedId === "cfg" ? "Copiado" : "Copiar JSON"}
                </button>
              </div>
              <pre className="surface-subtle overflow-x-auto p-4 font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                {mcpSnippet}
              </pre>
              <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Endpoint JSON-RPC 2.0 activo en <code className="font-mono">/api/v1/mcp</code>.
                Solo expone herramientas de lectura.
              </p>
            </section>
          </div>

          <section className="surface-card p-6">
            <h3 className="mb-3 font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Herramientas expuestas ({MCP_TOOLS.length})
            </h3>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {MCP_TOOLS.map((tool) => (
                <div key={tool.name} className="surface-subtle p-3">
                  <p className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                    {tool.name}
                  </p>
                  <p className="mt-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {tool.desc}
                  </p>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB: EXPORT CONTEXT */}
      {tab === "export" && (
        <section className="surface-card space-y-4 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                Exportar contexto para cualquier IA
              </h2>
              <p className="mt-0.5 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Genera una foto completa de tu cartera lista para pegar en ChatGPT, Claude o
                Gemini web sin necesidad de API keys.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-full bg-light-surface-container-low p-0.5 dark:bg-dark-surface-container-high">
                <button
                  type="button"
                  onClick={() => setExportFormat("markdown")}
                  className={exportFormat === "markdown" ? "pill-btn-active" : "pill-btn"}
                >
                  Markdown
                </button>
                <button
                  type="button"
                  onClick={() => setExportFormat("json")}
                  className={exportFormat === "json" ? "pill-btn-active" : "pill-btn"}
                >
                  JSON
                </button>
              </div>

              <button
                type="button"
                disabled={exportMut.isPending}
                onClick={() => exportMut.mutate(exportFormat)}
                className="primary-btn"
              >
                {exportMut.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                Generar snapshot
              </button>
            </div>
          </div>

          {exportPreview && (
            <div className="space-y-3">
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => void copyText(exportPreview, "exp")}
                  className="pill-btn inline-flex items-center gap-1.5"
                >
                  {copiedId === "exp" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedId === "exp" ? "Copiado" : "Copiar"}
                </button>
                <button
                  type="button"
                  onClick={downloadExport}
                  className="pill-btn inline-flex items-center gap-1.5"
                >
                  <Download className="h-3.5 w-3.5" />
                  Descargar
                </button>
              </div>
              <pre className="surface-subtle max-h-[460px] overflow-auto p-4 font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                {exportPreview}
              </pre>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
