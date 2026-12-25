export type ScheduleValue = "manual" | "daily" | "weekly" | "monthly" | "quarterly";

export const SCHEDULE_OPTIONS: { value: ScheduleValue; label: string; apiOnly?: boolean }[] = [
  { value: "manual", label: "Solo manual" },
  { value: "daily", label: "Diaria", apiOnly: true },
  { value: "weekly", label: "Semanal" },
  { value: "monthly", label: "Mensual" },
  { value: "quarterly", label: "Trimestral" },
];

export interface BrokerGuide {
  fileHint: string;
  steps: string[];
}

export const BROKER_GUIDES: Record<string, BrokerGuide> = {
  trade_republic: {
    fileHint: "Exportación de cuenta / extracto CSV o TXT",
    steps: [
      "En la app de Trade Republic, entra en tu Perfil → Actividad.",
      "Elige el rango de fechas (o desde el último movimiento) y descarga el extracto.",
      "Sube el archivo exportado aquí; las operaciones duplicadas se ignoran automáticamente.",
    ],
  },
  trading212: {
    fileHint: "CSV de historial de Trading 212",
    steps: [
      "En Trading 212 ve a Menú → Historial → Exportar CSV.",
      "Selecciona órdenes, dividendos, depósitos y retiradas del periodo deseado.",
      "Descarga el .csv y arrástralo directamente a TrackIt.",
    ],
  },
  revolut_x: {
    fileHint: "CSV de operaciones de Revolut X",
    steps: [
      "En Revolut X web ve a Historial / Transacciones → Exportar.",
      "Descarga el extracto en CSV con todas las operaciones y comisiones cripto.",
      "Si también subes Revolut banco, TrackIt detectará y evitará duplicar cripto.",
    ],
  },
  revolut: {
    fileHint: "CSV de extracto de cuenta Revolut",
    steps: [
      "En Revolut abre tu cuenta en EUR (o divisa) → Más → Extracto.",
      "Selecciona formato CSV y el periodo desde tu último movimiento.",
      "TrackIt separa automáticamente los movimientos bancarios (Ahorro) de las inversiones.",
    ],
  },
  interactive_brokers: {
    fileHint: "Activity Statement en CSV (.csv)",
    steps: [
      "En Client Portal ve a Performance & Reports → Statements → Activity.",
      "Selecciona periodo personalizado y formato CSV → Run.",
      "Descarga y sube el archivo CSV completo (incluye operaciones, dividendos, FX y posiciones).",
    ],
  },
};
