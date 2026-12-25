export interface BrokerMeta {
  label: string;
  short: string;
  brandColor: string;
  chartColorDark: string;
  chartColorLight: string;
  bannerUrl: string;
  logoUrl: string;
  bannerBg: string;
}

export const BROKER_META: Record<string, BrokerMeta> = {
  trade_republic: {
    label: "Trade Republic",
    short: "TR",
    brandColor: "#FFFFFF",
    chartColorDark: "#F4F4F5",
    chartColorLight: "#18181B",
    bannerUrl: "/banners/trade_republic.svg",
    logoUrl: "/logos/trade_republic.svg",
    bannerBg: "linear-gradient(135deg, #09090B 0%, #141416 60%, #222226 100%)",
  },
  trading212: {
    label: "Trading 212",
    short: "T212",
    brandColor: "#00BAFC",
    chartColorDark: "#22BDF0",
    chartColorLight: "#0086B8",
    bannerUrl: "/banners/trading212.svg",
    logoUrl: "/logos/trading212.svg",
    bannerBg: "linear-gradient(135deg, #1E2028 0%, #193342 58%, #0A4F6E 100%)",
  },
  revolut_x: {
    label: "Revolut X",
    short: "RevX",
    brandColor: "#F5A623",
    chartColorDark: "#F5A623",
    chartColorLight: "#D97706",
    bannerUrl: "/banners/revolut_x.svg",
    logoUrl: "/logos/revolut_x.svg",
    bannerBg: "linear-gradient(135deg, #F5A623 0%, #FBE3B5 28%, #FFFFFF 52%, #B9DEFF 76%, #3B9EFF 100%)",
  },
  revolut: {
    label: "Revolut",
    short: "Rev",
    brandColor: "#494FDF",
    chartColorDark: "#6C72F6",
    chartColorLight: "#3F45D1",
    bannerUrl: "/banners/revolut.svg",
    logoUrl: "/logos/revolut.svg",
    bannerBg: "linear-gradient(135deg, #0E1026 0%, #191E5A 60%, #2D33A8 100%)",
  },
  interactive_brokers: {
    label: "Interactive Brokers",
    short: "IBKR",
    brandColor: "#D81222",
    chartColorDark: "#EF4452",
    chartColorLight: "#C81020",
    bannerUrl: "/banners/interactive_brokers.svg",
    logoUrl: "/logos/interactive_brokers.svg",
    bannerBg: "linear-gradient(135deg, #14090B 0%, #290B10 60%, #4A0E16 100%)",
  },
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

export function brokerLabel(id: string): string {
  return BROKER_META[id]?.label ?? id;
}

export function brokerShort(id: string): string {
  return BROKER_META[id]?.short ?? id.toUpperCase();
}

export function brokerBannerUrl(id: string): string | null {
  return BROKER_META[id]?.bannerUrl ?? null;
}

export function brokerLogoUrl(id: string): string | null {
  return BROKER_META[id]?.logoUrl ?? null;
}

export function brokerBannerBg(id: string): string {
  return BROKER_META[id]?.bannerBg ?? "linear-gradient(135deg, #161618 0%, #242428 100%)";
}

export function brokerBrandColor(id: string): string {
  return BROKER_META[id]?.brandColor ?? "#777777";
}

export function brokerColor(id: string, theme: "dark" | "light" = "dark"): string {
  const meta = BROKER_META[id];
  if (meta) {
    return theme === "dark" ? meta.chartColorDark : meta.chartColorLight;
  }
  return theme === "dark" ? "#919191" : "#777777";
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

export const SECTOR_LABELS: Record<string, string> = {
  Technology: "Tecnología",
  "Financial Services": "Financiero",
  Healthcare: "Salud",
  "Consumer Cyclical": "Consumo discrecional",
  Industrials: "Industria",
  "Communication Services": "Comunicaciones",
  "Consumer Defensive": "Consumo básico",
  Energy: "Energía",
  "Basic Materials": "Materiales básicos",
  Utilities: "Utilities",
  "Real Estate": "Inmobiliario",
  Crypto: "Cripto",
  Commodities: "Materias primas",
  Unclassified: "Sin clasificar",
};

export const REGION_LABELS: Record<string, string> = {
  "North America": "Norteamérica",
  Europe: "Europa",
  "Asia-Pacific": "Asia-Pacífico",
  "Emerging Markets": "Emergentes",
  "Global / Crypto": "Global / Cripto",
  "Global / ETF": "Global (ETF)",
  Other: "Otras regiones",
  Unclassified: "Sin clasificar",
};

export const COUNTRY_LABELS: Record<string, string> = {
  "United States": "Estados Unidos",
  Canada: "Canadá",
  Spain: "España",
  Netherlands: "Países Bajos",
  France: "Francia",
  Germany: "Alemania",
  "United Kingdom": "Reino Unido",
  Ireland: "Irlanda",
  Switzerland: "Suiza",
  Denmark: "Dinamarca",
  Italy: "Italia",
  Sweden: "Suecia",
  Belgium: "Bélgica",
  Finland: "Finlandia",
  Norway: "Noruega",
  Austria: "Austria",
  Portugal: "Portugal",
  Luxembourg: "Luxemburgo",
  Poland: "Polonia",
  Japan: "Japón",
  Australia: "Australia",
  Singapore: "Singapur",
  "Hong Kong": "Hong Kong",
  "South Korea": "Corea del Sur",
  Taiwan: "Taiwán",
  "New Zealand": "Nueva Zelanda",
  Israel: "Israel",
  China: "China",
  India: "India",
  Brazil: "Brasil",
  Mexico: "México",
  "South Africa": "Sudáfrica",
  "Cayman Islands": "Islas Caimán",
  Bermuda: "Bermudas",
  Indonesia: "Indonesia",
  "Saudi Arabia": "Arabia Saudí",
  Global: "Global",
  "Global / ETF": "Global (ETF)",
  Unclassified: "Sin clasificar",
};

export function sectorLabel(key: string): string {
  return SECTOR_LABELS[key] ?? key;
}

export function regionLabel(key: string): string {
  return REGION_LABELS[key] ?? key;
}

export function countryLabel(key: string): string {
  return COUNTRY_LABELS[key] ?? key;
}
