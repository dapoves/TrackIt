export const BROKER_META: Record<string, { label: string; short: string }> = {
  trade_republic: { label: "Trade Republic", short: "TR" },
  trading212: { label: "Trading 212", short: "T212" },
  revolut_x: { label: "Revolut X", short: "RevX" },
  revolut: { label: "Revolut", short: "Rev" },
  interactive_brokers: { label: "Interactive Brokers", short: "IBKR" },
};

export const CLASS_LABELS: Record<string, string> = {
  ETF: "ETFs",
  STOCK: "Acciones",
  CRYPTO: "Cripto",
  BOND: "Bonos",
  COMMODITY: "Materias primas",
  CASH: "Efectivo",
  OTHER: "Otros",
};

const ASSET_CLASS_SINGULAR: Record<string, string> = {
  ETF: "ETF",
  STOCK: "Acción",
  CRYPTO: "Cripto",
  BOND: "Bono",
  COMMODITY: "Materia prima",
  CASH: "Efectivo",
  OTHER: "Otro",
};

export function assetClassSingleLabel(cls: string): string {
  return ASSET_CLASS_SINGULAR[cls] ?? cls;
}

const TX_TYPE_LABELS: Record<string, string> = {
  BUY: "Compra",
  SELL: "Venta",
  DIVIDEND: "Dividendo",
  INTEREST: "Intereses",
  DEPOSIT: "Depósito",
  WITHDRAWAL: "Retirada",
  FEE: "Comisión",
  TAX: "Impuesto",
  FX_CONVERSION: "Cambio de divisa",
  STAKING_REWARD: "Recompensa staking",
  TRANSFER_IN: "Traspaso entrada",
  TRANSFER_OUT: "Traspaso salida",
  SPLIT: "Split",
  CORPORATE_ACTION: "Acción corporativa",
};

export function txTypeLabel(txType: string): string {
  return TX_TYPE_LABELS[txType] ?? txType;
}

/** Pure neutral grayscale ramp (dark default). Use getChartTheme(theme).grayscaleRamp for theme-aware charts. */
export const CHART_COLORS = [
  "#E2E2E2",
  "#ABABAB",
  "#919191",
  "#777777",
  "#5E5E5E",
  "#474747",
  "#353535",
];

const BROKER_GRAY_DARK: Record<string, string> = {
  trade_republic: "#E2E2E2",
  interactive_brokers: "#ABABAB",
  trading212: "#919191",
  revolut_x: "#777777",
  revolut: "#5E5E5E",
};

const BROKER_GRAY_LIGHT: Record<string, string> = {
  trade_republic: "#1B1B1B",
  interactive_brokers: "#474747",
  trading212: "#5E5E5E",
  revolut_x: "#777777",
  revolut: "#919191",
};

export function brokerLabel(id: string): string {
  return BROKER_META[id]?.label ?? id;
}

export function brokerShort(id: string): string {
  return BROKER_META[id]?.short ?? id.toUpperCase();
}

export function brokerColor(id: string, theme: "dark" | "light" = "dark"): string {
  const map = theme === "dark" ? BROKER_GRAY_DARK : BROKER_GRAY_LIGHT;
  return map[id] ?? (theme === "dark" ? "#919191" : "#777777");
}

export function formatMoney(
  value: string | number | null | undefined,
  currency = "EUR",
  signed = false,
): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = typeof value === "number" ? value : Number(value);
  if (Number.isNaN(n)) return "—";
  const formatted = new Intl.NumberFormat("es-ES", {
    style: "currency",
    currency: currency.length === 3 ? currency : "EUR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    useGrouping: true,
  }).format(Math.abs(n));
  if (signed && n > 0) return `+${formatted}`;
  if (n < 0) return `-${formatted}`;
  return formatted;
}

export function formatNumber(value: string | number | null | undefined, maxDecimals = 4): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = typeof value === "number" ? value : Number(value);
  if (Number.isNaN(n)) return "—";
  return new Intl.NumberFormat("es-ES", {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  }).format(n);
}

export function formatPct(value: string | number | null | undefined, signed = true): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = typeof value === "number" ? value : Number(value);
  if (Number.isNaN(n)) return "—";
  const txt = `${Math.abs(n).toFixed(2).replace(".", ",")}\u202F%`;
  if (signed && n > 0) return `+${txt}`;
  if (n < 0) return `-${txt}`;
  return txt;
}

export function formatShortDate(iso: string): string {
  if (!iso) return "—";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? parseIsoDate(iso) : new Date(iso);
  if (!d || Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return new Intl.DateTimeFormat("es-ES", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

export function formatMonthLabel(ym: string): string {
  if (ym === "all") return "Todo el periodo";
  const [y, m] = ym.split("-");
  if (!y || !m) return ym;
  const d = new Date(Number(y), Number(m) - 1, 1);
  const label = new Intl.DateTimeFormat("es-ES", { month: "long", year: "numeric" }).format(d);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export type ChartDateAxisMode = "day" | "month" | "month-year";

function parseIsoDate(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(year, month - 1, day);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

function shortMonthEs(d: Date): string {
  const raw = new Intl.DateTimeFormat("es-ES", { month: "short" }).format(d).replace(/\.$/, "");
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

export function formatChartAxisDate(
  iso: string,
  mode: ChartDateAxisMode,
  includeYearOnJan = true,
): string {
  const d = parseIsoDate(iso);
  if (!d) return iso;
  if (mode === "day") {
    return `${d.getDate()} ${shortMonthEs(d).toLowerCase()}`;
  }
  if (mode === "month-year") {
    return `${shortMonthEs(d)} ${d.getFullYear()}`;
  }
  if (includeYearOnJan && d.getMonth() === 0) {
    return `${shortMonthEs(d)} ${d.getFullYear()}`;
  }
  return shortMonthEs(d);
}

export function formatChartTooltipDate(iso: string): string {
  const d = parseIsoDate(iso);
  if (!d) return iso;
  return `${d.getDate()} ${shortMonthEs(d).toLowerCase()} ${d.getFullYear()}`;
}

export function deltaTone(value: string | number | null | undefined): string {
  const n = typeof value === "number" ? value : Number(value ?? 0);
  if (n > 0) return "text-light-gain dark:text-dark-gain";
  if (n < 0) return "text-light-loss dark:text-dark-loss";
  return "text-light-on-surface-variant dark:text-dark-on-surface-variant";
}

export function deltaBadgeTone(value: string | number | null | undefined): string {
  const n = typeof value === "number" ? value : Number(value ?? 0);
  if (n > 0) {
    return "bg-light-gain-container text-light-on-gain-container dark:bg-dark-gain-container dark:text-dark-on-gain-container";
  }
  if (n < 0) {
    return "bg-light-loss-container text-light-on-loss-container dark:bg-dark-loss-container dark:text-dark-on-loss-container";
  }
  return "bg-light-surface-container-low text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant";
}
