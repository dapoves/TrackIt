import { supabase } from "./supabase";

export interface OverviewResponse {
  base_currency: string;
  as_of: string;
  total_market_value: string;
  total_cash: string;
  total_wealth: string;
  cash_by_broker: Record<string, string>;
  cash_sources: Record<string, string>;
  money_invested_net: string;
  invest_diff_base: string;
  invest_diff_pct: string;
  has_investments: boolean;
  total_cost_basis_fifo: string;
  total_cost_basis_avg: string;
  total_unrealized_pnl_fifo: string;
  total_unrealized_pnl_avg: string;
  total_unrealized_pct: string;
  daily_change_base: string;
  daily_change_pct: string;
  total_realized_pnl: string;
  total_asset_return: string;
  total_fx_impact: string;
  total_dividends: string;
  total_dividends_net?: string;
  total_interest: string;
  total_fees: string;
  total_taxes: string;
  total_deposits: string;
  total_withdrawals: string;
  net_deposits: string;
  xirr_pct: string | null;
  open_positions_count: number;
  closed_positions_count: number;
  realized_sales_count: number;
  unmatched_sells_count?: number;
  missing_fx_pairs?: string[];
  data_warnings?: { code: string; severity: string; message: string }[];
}

export interface HistoryPoint {
  date: string;
  total: string;
  invested: string;
  cash: string;
  net_deployed: string;
  no_invest_total: string | null;
  twr_pct: string;
  by_broker: Record<string, string>;
  invested_by_broker: Record<string, string>;
  deployed_by_broker?: Record<string, string>;
  benchmark_pct?: string;
}

export interface HistoryResponse {
  base_currency: string;
  period: string;
  brokers: string[];
  cash_sources?: Record<string, string>;
  has_investments?: boolean;
  benchmark: string | null;
  benchmarks_available: { symbol: string; name: string }[];
  series: HistoryPoint[];
}

export interface PositionItem {
  asset_id: string;
  isin: string | null;
  ticker: string | null;
  name: string;
  asset_class: string;
  native_currency: string;
  quantity: string;
  brokers: Record<string, string>;
  cost_basis_base: string;
  avg_cost_base: string;
  current_price_native: string;
  price_currency: string;
  price_source: string;
  price_as_of: string | null;
  fx_to_base: string;
  market_value_base: string;
  unrealized_pnl_base: string;
  unrealized_pnl_pct: string;
  daily_change_base: string;
  daily_change_pct: string;
  asset_return_base: string;
  fx_impact_base: string;
  realized_pnl_base: string;
  dividends_base: string;
  fees_base: string;
  weight_pct: string;
  fx_missing?: boolean;
  open_lots_count: number;
}

export interface PositionsResponse {
  base_currency: string;
  method: "fifo" | "avg";
  positions: PositionItem[];
  closed_positions: {
    asset_id: string;
    ticker: string | null;
    isin: string | null;
    name: string;
    asset_class: string;
    realized_pnl_base: string;
    dividends_base: string;
    fees_base: string;
  }[];
}

export interface PositionDetailResponse {
  asset_id: string;
  isin: string | null;
  ticker: string | null;
  name: string;
  asset_class: string;
  currency: string;
  exchange: string | null;
  market_symbol: string | null;
  summary: {
    quantity: string;
    brokers: Record<string, string>;
    cost_basis_fifo_base: string;
    avg_cost_fifo_base: string;
    cost_basis_avg_base: string;
    avg_cost_avg_base: string;
    current_price_native: string;
    price_currency: string;
    market_value_base: string;
    unrealized_pnl_fifo_base: string;
    unrealized_pnl_pct: string;
    daily_change_base: string;
    daily_change_pct: string;
    asset_return_base: string;
    fx_impact_base: string;
    realized_pnl_base: string;
    dividends_base: string;
    fees_base: string;
    weight_pct: string;
  } | null;
  open_lots: {
    acquired_at: string;
    broker: string;
    quantity: string;
    cost_basis_base: string;
    unit_cost_base: string;
  }[];
  price_history: { date: string; close: string }[];
  transactions: {
    id: string;
    executed_at: string;
    broker: string;
    tx_type: string;
    quantity: string;
    unit_price: string | null;
    gross_amount: string;
    fee: string;
    currency: string;
  }[];
}

export interface LookthroughHoldingItem {
  key: string;
  symbol: string;
  name: string;
  direct_value: string;
  etf_value: string;
  total_value: string;
  weight_pct: string;
  sources: { etf: string; value: string }[];
}

export interface DiversificationCoverage {
  sector_pct: string;
  country_pct: string;
  etf_lookthrough_pct: string;
  enriched_assets: number;
  total_assets: number;
}

export interface DiversificationResponse {
  base_currency: string;
  total_market_value: string;
  by_asset_class: { key: string; value: string; weight_pct: string }[];
  by_broker: { key: string; value: string; weight_pct: string }[];
  by_currency: { key: string; value: string; weight_pct: string }[];
  by_holding: { key: string; name: string; value: string; weight_pct: string }[];
  by_sector?: { key: string; value: string; weight_pct: string }[];
  by_country?: { key: string; value: string; weight_pct: string }[];
  by_region?: { key: string; value: string; weight_pct: string }[];
  lookthrough_holdings?: LookthroughHoldingItem[];
  coverage?: DiversificationCoverage;
}

export interface IncomeResponse {
  base_currency: string;
  totals: { dividends: string; interest: string; fees: string; taxes: string };
  by_month: {
    month: string;
    dividends: string;
    interest: string;
    fees: string;
    taxes: string;
  }[];
  by_broker: Record<string, { dividends: string; interest: string; fees: string; taxes: string }>;
}

export interface RealizedResponse {
  base_currency: string;
  year: number | null;
  total_realized_pnl: string;
  count: number;
  sales: {
    tx_id: string;
    sold_at: string;
    acquired_at: string;
    broker: string;
    asset: string;
    asset_name: string;
    isin: string | null;
    ticker: string | null;
    quantity: string;
    proceeds_base: string;
    cost_basis_base: string;
    fee_base: string;
    realized_pnl_base: string;
  }[];
}

export interface ReconciliationResponse {
  items: {
    scope: string;
    ticker: string | null;
    isin: string | null;
    as_of: string;
    broker_qty: string;
    computed_qty: string;
    diff: string;
    matched: boolean;
    currency: string;
  }[];
}

export interface SavingsSummaryResponse {
  selected_month: string;
  available_months: string[];
  categories_catalog: string[];
  income: string;
  expenses: string;
  net_savings: string;
  savings_rate_pct: string;
  transaction_count: number;
  by_category: { category: string; amount: string; share_pct: string }[];
  monthly_evolution: { month: string; income: string; expenses: string; net: string }[];
}

export interface SavingsTxItem {
  id: string;
  date: string;
  broker: string;
  merchant: string;
  merchant_key: string;
  category: string;
  direction: "in" | "out";
  amount: string;
  currency: string;
  tx_type: string;
}

export interface ImportBatchItem {
  id: string;
  broker: string;
  source_filename: string;
  status: string;
  inserted_count: number;
  duplicate_count: number;
  skipped_count: number;
  snapshot_count: number;
  warnings: string[];
  created_at: string;
}

export interface ImportPreviewResponse {
  broker: string;
  source_filename: string;
  total_parsed: number;
  new_count: number;
  duplicate_count: number;
  banking_activity_count: number;
  skipped_rows: number;
  by_tx_type: Record<string, number>;
  position_snapshots_count: number;
  cash_snapshots_count: number;
  cross_broker_crypto_overlaps: number;
  warnings: string[];
}

export interface BrokerConnectionItem {
  broker: string;
  sync_mode: "manual" | "api_official" | "email_inbound" | "aggregator";
  schedule: "manual" | "daily" | "weekly" | "monthly" | "quarterly";
  enabled: boolean;
  notes: string | null;
  supports_official_api: boolean;
  has_credentials: boolean;
  credential_hint: string | null;
  has_pending_sync: boolean;
  last_status: string | null;
  is_connected: boolean;
  freshness_status: "not_connected" | "up_to_date" | "due" | "error";
  batch_count: number;
  tx_count: number;
  last_import_at: string | null;
  last_synced_at: string | null;
  last_event_at: string | null;
  recommended_from_date: string | null;
  days_since_import: number | null;
  days_since_event: number | null;
  next_due_at: string | null;
  last_warnings_count: number;
  last_error: string | null;
}

export interface Trading212SyncResponse {
  status: "completed" | "processing";
  broker: string;
  inserted_count?: number;
  duplicate_count?: number;
  skipped_count?: number;
  pending_report_id?: string;
  report_status?: string;
  retry_after_sec?: number;
  message?: string;
  warnings?: string[];
  last_synced_at?: string;
  account_summary?: {
    currency?: string;
    totalValue?: number;
    cash?: { availableToTrade?: number; inPies?: number; reservedForOrders?: number };
  };
}

export interface ConnectionsResponse {
  connections: BrokerConnectionItem[];
  summary: {
    connected_count: number;
    due_count: number;
    total_supported: number;
  };
}

export interface PreferencesResponse {
  base_currency: string;
  default_benchmark: string;
  theme: "dark" | "light";
}

export interface AIProviderInfo {
  id: string;
  name: string;
  default_model: string;
  models: string[];
}

export interface AIProviderKeyItem {
  provider: string;
  key_hint: string;
  default_model: string;
  base_url: string | null;
  is_active: boolean;
  updated_at: string;
}

export interface AIConversationSummary {
  id: string;
  title: string;
  provider: string;
  model: string;
  updated_at: string;
}

export interface AIMessageItem {
  id: string;
  role: "user" | "assistant";
  content: string;
  tool_calls_log: { tool: string; args?: Record<string, unknown> }[];
  created_at: string;
}

export interface AIConversationDetail {
  id: string;
  title: string;
  provider: string;
  model: string;
  messages: AIMessageItem[];
}

export interface MCPTokenItem {
  id: string;
  name: string;
  token_hint: string;
  is_revoked: boolean;
  last_used_at: string | null;
  created_at: string;
}

export interface MCPTokenCreated {
  id: string;
  name: string;
  token: string;
  token_hint: string;
  endpoint: string;
}

export interface ExportContextResponse {
  format: "markdown" | "json";
  markdown?: string;
  data?: Record<string, unknown>;
}

export interface AuthConfigResponse {
  auth_required: boolean;
  beta_invite_required: boolean;
  supabase_configured: boolean;
}

export interface AuthMeResponse {
  id: string | null;
  email: string | null;
  display_name: string;
  role: "admin" | "member";
  has_profile: boolean;
  needs_invite: boolean;
  is_local_dev: boolean;
  legacy_unclaimed_count: number;
}

export interface BetaInviteItem {
  id: string;
  code: string;
  email: string | null;
  note: string | null;
  max_uses: number;
  uses_count: number;
  is_active: boolean;
  expires_at: string | null;
  created_at: string;
}

export interface InviteValidateResponse {
  valid: boolean;
  code?: string;
  email_restricted?: boolean;
  reason?: string;
}

const API_BASE = ((import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "").replace(
  /\/+$/,
  "",
);

let authTokenGetter: (() => string | null) | null = null;

export function setAuthTokenGetter(getter: (() => string | null) | null) {
  authTokenGetter = getter;
}

function buildHeaders(baseHeaders: HeadersInit | undefined, token: string | null): Headers {
  const headers = new Headers(baseHeaders);
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  return headers;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  let token = authTokenGetter?.() ?? null;
  if (!token && supabase) {
    const { data } = await supabase.auth.getSession();
    token = data.session?.access_token ?? null;
  }
  const target = url.startsWith("http") ? url : `${API_BASE}${url}`;
  let res = await fetch(target, { ...init, headers: buildHeaders(init?.headers, token) });
  if (res.status === 401 && supabase) {
    const { data } = await supabase.auth.refreshSession();
    const refreshedToken = data.session?.access_token ?? null;
    if (refreshedToken) {
      res = await fetch(target, {
        ...init,
        headers: buildHeaders(init?.headers, refreshedToken),
      });
    }
  }
  if (!res.ok) {
    const body = await res.text();
    let detail: string | undefined;
    try {
      const parsed = JSON.parse(body) as { detail?: unknown };
      if (typeof parsed?.detail === "string" && parsed.detail.trim()) {
        detail = parsed.detail.trim();
      }
    } catch {
      // Non-JSON error body; fall back to raw text.
    }
    throw new Error(detail ? `HTTP ${res.status}: ${detail}` : body || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getOverview: (baseCurrency = "EUR") =>
    requestJson<OverviewResponse>(`/api/v1/analytics/overview?base_currency=${baseCurrency}`),
  getHistory: (period: string, baseCurrency = "EUR", benchmark?: string | null) => {
    const qs = new URLSearchParams({ period, base_currency: baseCurrency });
    if (benchmark) qs.set("benchmark", benchmark);
    return requestJson<HistoryResponse>(`/api/v1/analytics/history?${qs.toString()}`);
  },
  getPositions: (method: "fifo" | "avg" = "fifo", baseCurrency = "EUR") =>
    requestJson<PositionsResponse>(
      `/api/v1/analytics/positions?method=${method}&base_currency=${baseCurrency}`,
    ),
  getPositionDetail: (assetId: string, baseCurrency = "EUR") =>
    requestJson<PositionDetailResponse>(
      `/api/v1/analytics/positions/${assetId}?base_currency=${baseCurrency}`,
    ),
  getDiversification: (baseCurrency = "EUR") =>
    requestJson<DiversificationResponse>(
      `/api/v1/analytics/diversification?base_currency=${baseCurrency}`,
    ),
  getIncome: (baseCurrency = "EUR") =>
    requestJson<IncomeResponse>(`/api/v1/analytics/income?base_currency=${baseCurrency}`),
  getRealized: (year?: number | null, baseCurrency = "EUR") => {
    const qs = new URLSearchParams({ base_currency: baseCurrency });
    if (year) qs.set("year", String(year));
    return requestJson<RealizedResponse>(`/api/v1/analytics/realized?${qs.toString()}`);
  },
  getReconciliation: () => requestJson<ReconciliationResponse>("/api/v1/analytics/reconciliation"),
  syncMarketData: (baseCurrency = "EUR") =>
    requestJson<Record<string, unknown>>(
      `/api/v1/analytics/sync-market-data?base_currency=${baseCurrency}`,
      { method: "POST" },
    ),
  getSavingsSummary: (month?: string, includeTransfers = false) => {
    const qs = new URLSearchParams({ include_transfers: String(includeTransfers) });
    if (month) qs.set("month", month);
    return requestJson<SavingsSummaryResponse>(`/api/v1/savings/summary?${qs.toString()}`);
  },
  getSavingsTransactions: (params: {
    month?: string;
    category?: string;
    search?: string;
    includeTransfers?: boolean;
  }) => {
    const qs = new URLSearchParams({
      include_transfers: String(params.includeTransfers ?? false),
    });
    if (params.month) qs.set("month", params.month);
    if (params.category) qs.set("category", params.category);
    if (params.search) qs.set("search", params.search);
    return requestJson<{ categories: string[]; items: SavingsTxItem[] }>(
      `/api/v1/savings/transactions?${qs.toString()}`,
    );
  },
  saveMerchantRule: (merchant: string, category: string) =>
    requestJson<{ merchant_key: string; category: string }>("/api/v1/savings/merchant-rules", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ merchant, category }),
    }),
  listImports: () => requestJson<ImportBatchItem[]>("/api/v1/imports"),
  syncAssetMetadata: (force = false) =>
    requestJson<{ updated: number; skipped: number; warnings: string[] }>(
      `/api/v1/analytics/sync-metadata?force=${String(force)}`,
      { method: "POST" },
    ),
  getConnections: () => requestJson<ConnectionsResponse>("/api/v1/connections"),
  updateConnection: (
    broker: string,
    payload: {
      schedule?: "manual" | "daily" | "weekly" | "monthly" | "quarterly";
      enabled?: boolean;
      notes?: string | null;
    },
  ) =>
    requestJson<{
      broker: string;
      sync_mode: string;
      schedule: string;
      enabled: boolean;
      notes: string | null;
      updated_at: string;
    }>(`/api/v1/connections/${broker}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  saveTrading212Credentials: (payload: {
    api_key: string;
    api_secret: string;
    environment: "live" | "demo";
  }) =>
    requestJson<{
      broker: string;
      sync_mode: string;
      schedule: string;
      has_credentials: boolean;
      credential_hint: string | null;
    }>("/api/v1/connections/trading212/credentials", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  disconnectTrading212Credentials: () =>
    requestJson<{ broker: string; has_credentials: boolean; sync_mode: string }>(
      "/api/v1/connections/trading212/credentials",
      { method: "DELETE" },
    ),
  syncTrading212: () =>
    requestJson<Trading212SyncResponse>("/api/v1/connections/trading212/sync", {
      method: "POST",
    }),
  deleteImport: (batchId: string) =>
    requestJson<{ status: string }>(`/api/v1/imports/${batchId}`, { method: "DELETE" }),
  previewImport: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return requestJson<ImportPreviewResponse>("/api/v1/imports/preview", {
      method: "POST",
      body: form,
    });
  },
  commitImport: (
    file: File,
    opts: { includeBanking: boolean; skipOverlaps: boolean },
  ) => {
    const form = new FormData();
    form.append("file", file);
    const qs = new URLSearchParams({
      include_banking: String(opts.includeBanking),
      skip_overlapping_revolut_crypto: String(opts.skipOverlaps),
    });
    return requestJson<Record<string, unknown>>(`/api/v1/imports/commit?${qs.toString()}`, {
      method: "POST",
      body: form,
    });
  },
  getPreferences: () => requestJson<PreferencesResponse>("/api/v1/preferences"),
  updatePreferences: (patch: Partial<PreferencesResponse>) =>
    requestJson<PreferencesResponse>("/api/v1/preferences", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }),
  getAIProviders: () =>
    requestJson<{ providers: AIProviderInfo[] }>("/api/v1/ai/providers"),
  listAIKeys: () =>
    requestJson<{ keys: AIProviderKeyItem[] }>("/api/v1/ai/keys"),
  saveAIKey: (payload: {
    provider: string;
    api_key: string;
    default_model?: string;
    base_url?: string | null;
  }) =>
    requestJson<AIProviderKeyItem>("/api/v1/ai/keys", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  deleteAIKey: (provider: string) =>
    requestJson<{ status: string; provider: string }>(`/api/v1/ai/keys/${provider}`, {
      method: "DELETE",
    }),
  listAIConversations: () =>
    requestJson<{ conversations: AIConversationSummary[] }>("/api/v1/ai/conversations"),
  createAIConversation: (payload: { title?: string; provider: string; model?: string }) =>
    requestJson<AIConversationSummary>("/api/v1/ai/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  getAIConversation: (id: string) =>
    requestJson<AIConversationDetail>(`/api/v1/ai/conversations/${id}`),
  deleteAIConversation: (id: string) =>
    requestJson<{ status: string; id: string }>(`/api/v1/ai/conversations/${id}`, {
      method: "DELETE",
    }),
  sendAIMessage: (conversationId: string, content: string) =>
    requestJson<{ user_message_id: string; assistant_message: AIMessageItem }>(
      `/api/v1/ai/conversations/${conversationId}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      },
    ),
  exportAIContext: (format: "markdown" | "json", baseCurrency = "EUR") =>
    requestJson<ExportContextResponse>(
      `/api/v1/ai/export-context?format=${format}&base_currency=${baseCurrency}`,
    ),
  listMCPTokens: () =>
    requestJson<{ tokens: MCPTokenItem[] }>("/api/v1/mcp/tokens"),
  createMCPToken: (name: string) =>
    requestJson<MCPTokenCreated>("/api/v1/mcp/tokens", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }),
  revokeMCPToken: (id: string) =>
    requestJson<{ status: string; id: string }>(`/api/v1/mcp/tokens/${id}`, {
      method: "DELETE",
    }),
  getAuthConfig: () => requestJson<AuthConfigResponse>("/api/v1/auth/config"),
  getAuthMe: () => requestJson<AuthMeResponse>("/api/v1/auth/me"),
  updateProfile: (displayName: string) =>
    requestJson<{ display_name: string }>("/api/v1/auth/profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ display_name: displayName }),
    }),
  validateInvite: (code: string) =>
    requestJson<InviteValidateResponse>("/api/v1/invites/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    }),
  redeemInvite: (code: string, displayName?: string) =>
    requestJson<{ status: string; role: string; display_name?: string }>(
      "/api/v1/auth/redeem-invite",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, display_name: displayName }),
      },
    ),
  claimLegacyData: () =>
    requestJson<{ status: string; owner_id: string; counts: Record<string, number> }>(
      "/api/v1/auth/claim-legacy",
      { method: "POST" },
    ),
  listInvites: () => requestJson<{ invites: BetaInviteItem[] }>("/api/v1/invites"),
  createInvite: (payload: {
    email?: string | null;
    note?: string | null;
    max_uses?: number;
    expires_in_days?: number | null;
  }) =>
    requestJson<BetaInviteItem>("/api/v1/invites", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  revokeInvite: (id: string) =>
    requestJson<{ status: string; id: string }>(`/api/v1/invites/${id}`, {
      method: "DELETE",
    }),
};
