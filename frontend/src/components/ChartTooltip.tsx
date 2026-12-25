export interface ChartTooltipEntry {
  dataKey?: string | number | ((obj: unknown) => unknown);
  name?: string | number;
  value?: string | number | ReadonlyArray<string | number>;
  color?: string;
  payload?: unknown;
}

export type TooltipMarkerStyle = "solid" | "dashed" | "dotted" | "dot";

interface ChartTooltipProps {
  active?: boolean;
  label?: string | number;
  payload?: ReadonlyArray<ChartTooltipEntry>;
  formatLabel?: (label: string) => string;
  formatValue: (value: number, key: string) => string;
  formatName?: (key: string, entry: ChartTooltipEntry) => string;
  markerStyleForKey?: (key: string) => TooltipMarkerStyle;
}

function resolveColor(entry: ChartTooltipEntry): string | undefined {
  if (
    typeof entry.payload === "object" &&
    entry.payload !== null &&
    "fill" in entry.payload &&
    typeof entry.payload.fill === "string"
  ) {
    return entry.payload.fill;
  }
  return entry.color;
}

export function ChartTooltip({
  active,
  label,
  payload,
  formatLabel,
  formatValue,
  formatName,
  markerStyleForKey,
}: ChartTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const rows = payload.filter((entry) => entry.value !== null && entry.value !== undefined);
  if (rows.length === 0) return null;

  const headerText =
    formatLabel && label !== undefined && label !== null && String(label) !== ""
      ? formatLabel(String(label))
      : null;

  return (
    <div className="rounded-xl border border-light-outline-variant bg-light-surface-container-lowest px-3 py-2 shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-highest dark:shadow-none">
      {headerText && (
        <p className="mb-1.5 font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {headerText}
        </p>
      )}
      <div className="flex flex-col gap-1">
        {rows.map((entry, idx) => {
          const key =
            typeof entry.dataKey === "string" || typeof entry.dataKey === "number"
              ? String(entry.dataKey)
              : String(idx);
          const rawVal = Array.isArray(entry.value) ? entry.value[0] : entry.value;
          const numVal = Number(rawVal ?? 0);
          const marker = markerStyleForKey?.(key) ?? "solid";
          const color = resolveColor(entry);
          const name = formatName ? formatName(key, entry) : String(entry.name ?? key);

          return (
            <div key={key} className="flex items-center justify-between gap-4 text-body-sm">
              <span className="inline-flex items-center gap-1.5 text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {marker === "dot" ? (
                  <span
                    className="inline-block h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: color }}
                  />
                ) : marker === "dashed" ? (
                  <span
                    className="inline-block h-0 w-3 shrink-0 border-t border-dashed"
                    style={{ borderColor: color }}
                  />
                ) : marker === "dotted" ? (
                  <span
                    className="inline-block h-0 w-3 shrink-0 border-t border-dotted"
                    style={{ borderColor: color }}
                  />
                ) : (
                  <span
                    className="inline-block h-0.5 w-3 shrink-0"
                    style={{ backgroundColor: color }}
                  />
                )}
                <span>{name}</span>
              </span>
              <span className="font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                {formatValue(numVal, key)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
