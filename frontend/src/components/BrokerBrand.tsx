import type { ReactNode } from "react";
import type { ThemeMode } from "../lib/chartTheme";
import {
  brokerBannerBg,
  brokerBannerUrl,
  brokerBrandColor,
  brokerColor,
  brokerLabel,
  brokerLogoUrl,
  brokerShort,
} from "../lib/format";

interface BrokerBannerProps {
  broker: string;
  className?: string;
  heightClass?: string;
  fit?: "cover" | "contain";
  overlay?: ReactNode;
}

export function BrokerBanner({
  broker,
  className = "",
  heightClass = "h-[74px]",
  fit = "contain",
  overlay,
}: BrokerBannerProps) {
  const url = brokerBannerUrl(broker);
  const label = brokerLabel(broker);
  const accent = brokerBrandColor(broker);
  const bg = brokerBannerBg(broker);

  return (
    <div
      className={`relative w-full overflow-hidden ${heightClass} ${className}`}
      style={{
        background: bg,
        borderBottom: fit === "contain" ? `3px solid ${accent}` : undefined,
      }}
    >
      {url ? (
        <img
          src={url}
          alt={label}
          className={
            fit === "cover"
              ? "h-full w-full object-cover"
              : "h-full w-auto max-w-full object-contain object-left"
          }
          loading="lazy"
          decoding="async"
        />
      ) : (
        <div className="flex h-full w-full items-center px-5 font-headline text-title-md text-white">
          {label}
        </div>
      )}
      {overlay && (
        <div className="pointer-events-none absolute right-2.5 top-2.5">
          {overlay}
        </div>
      )}
    </div>
  );
}

interface BrokerLogoTileProps {
  broker: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}

export function BrokerLogoTile({
  broker,
  size = "md",
  className = "",
}: BrokerLogoTileProps) {
  const dims =
    size === "sm"
      ? "h-6 w-6 rounded-md"
      : size === "lg"
        ? "h-10 w-10 rounded-xl"
        : "h-9 w-9 rounded-lg";

  const logoUrl = brokerLogoUrl(broker);
  const label = brokerLabel(broker);

  if (logoUrl) {
    return (
      <img
        src={logoUrl}
        alt={label}
        title={label}
        className={`shrink-0 overflow-hidden object-cover ${dims} ${className}`}
        loading="lazy"
        decoding="async"
      />
    );
  }

  return (
    <span
      title={label}
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center border border-light-outline-variant bg-light-surface-container-low font-mono text-[10px] font-semibold text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface ${dims} ${className}`}
    >
      {brokerShort(broker)}
    </span>
  );
}

interface BrokerColorDotProps {
  broker: string;
  theme?: ThemeMode;
  className?: string;
}

export function BrokerColorDot({
  broker,
  theme = "dark",
  className = "h-2 w-2",
}: BrokerColorDotProps) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block shrink-0 rounded-full ${className}`}
      style={{ backgroundColor: brokerColor(broker, theme) }}
    />
  );
}

interface BrokerBadgeProps {
  broker: string;
  theme?: ThemeMode;
  fullLabel?: boolean;
  className?: string;
}

export function BrokerBadge({
  broker,
  theme = "dark",
  fullLabel = false,
  className = "",
}: BrokerBadgeProps) {
  const color = brokerColor(broker, theme);
  const label = brokerLabel(broker);
  return (
    <span title={label} className={`broker-badge gap-1.5 ${className}`}>
      <span
        aria-hidden="true"
        className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: color }}
      />
      <span>{fullLabel ? label : brokerShort(broker)}</span>
    </span>
  );
}
