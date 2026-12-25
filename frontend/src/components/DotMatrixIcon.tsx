export type DotMatrixVariant =
  | "wealth"
  | "trend"
  | "daily"
  | "savings"
  | "income"
  | "expense"
  | "rate"
  | "tax"
  | "dividend"
  | "interest"
  | "fees"
  | "key"
  | "link"
  | "bot";

interface DotMatrixIconProps {
  variant: DotMatrixVariant;
  className?: string;
}

export function DotMatrixIcon({ variant, className = "h-[18px] w-[18px] shrink-0" }: DotMatrixIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      {variant === "wealth" && (
        <>
          <circle cx="12" cy="12" r="2" />
          <circle cx="7" cy="12" r="1.5" />
          <circle cx="17" cy="12" r="1.5" />
          <circle cx="12" cy="7" r="1.5" />
          <circle cx="12" cy="17" r="1.5" />
        </>
      )}
      {variant === "trend" && (
        <>
          <circle cx="5" cy="17" r="1.5" />
          <circle cx="9" cy="13" r="1.5" />
          <circle cx="13" cy="13" r="1.5" />
          <circle cx="17" cy="9" r="1.5" />
          <circle cx="20" cy="6" r="1.5" />
        </>
      )}
      {variant === "daily" && (
        <>
          <circle cx="12" cy="5" r="1.5" />
          <circle cx="12" cy="9" r="1.5" />
          <circle cx="12" cy="13" r="1.5" />
          <circle cx="8" cy="9" r="1.5" />
          <circle cx="16" cy="9" r="1.5" />
        </>
      )}
      {variant === "savings" && (
        <>
          <circle cx="7" cy="8" r="1.4" />
          <circle cx="11" cy="8" r="1.4" />
          <circle cx="15" cy="8" r="1.4" />
          <circle cx="7" cy="12" r="1.4" />
          <circle cx="15" cy="12" r="1.4" />
          <circle cx="7" cy="16" r="1.4" />
          <circle cx="11" cy="16" r="1.4" />
          <circle cx="15" cy="16" r="1.4" />
        </>
      )}
      {variant === "income" && (
        <>
          <circle cx="12" cy="19" r="1.5" />
          <circle cx="12" cy="15" r="1.5" />
          <circle cx="12" cy="11" r="1.5" />
          <circle cx="12" cy="7" r="1.5" />
          <circle cx="8" cy="11" r="1.5" />
          <circle cx="16" cy="11" r="1.5" />
        </>
      )}
      {variant === "expense" && (
        <>
          <circle cx="12" cy="5" r="1.5" />
          <circle cx="12" cy="9" r="1.5" />
          <circle cx="12" cy="13" r="1.5" />
          <circle cx="12" cy="17" r="1.5" />
          <circle cx="8" cy="13" r="1.5" />
          <circle cx="16" cy="13" r="1.5" />
        </>
      )}
      {variant === "rate" && (
        <>
          <circle cx="7" cy="7" r="1.5" />
          <circle cx="17" cy="17" r="1.5" />
          <circle cx="16" cy="8" r="1.3" />
          <circle cx="12" cy="12" r="1.3" />
          <circle cx="8" cy="16" r="1.3" />
        </>
      )}
      {variant === "tax" && (
        <>
          <circle cx="8" cy="6" r="1.4" />
          <circle cx="12" cy="6" r="1.4" />
          <circle cx="16" cy="6" r="1.4" />
          <circle cx="8" cy="11" r="1.4" />
          <circle cx="12" cy="11" r="1.4" />
          <circle cx="8" cy="16" r="1.4" />
          <circle cx="16" cy="16" r="1.4" />
        </>
      )}
      {variant === "dividend" && (
        <>
          <circle cx="6" cy="17" r="1.5" />
          <circle cx="12" cy="13" r="1.5" />
          <circle cx="12" cy="17" r="1.5" />
          <circle cx="18" cy="8" r="1.5" />
          <circle cx="18" cy="13" r="1.5" />
          <circle cx="18" cy="17" r="1.5" />
        </>
      )}
      {variant === "interest" && (
        <>
          <circle cx="12" cy="6" r="1.5" />
          <circle cx="8" cy="10" r="1.4" />
          <circle cx="16" cy="10" r="1.4" />
          <circle cx="8" cy="14" r="1.4" />
          <circle cx="16" cy="14" r="1.4" />
          <circle cx="12" cy="18" r="1.5" />
        </>
      )}
      {variant === "fees" && (
        <>
          <circle cx="7" cy="12" r="1.5" />
          <circle cx="11" cy="12" r="1.5" />
          <circle cx="15" cy="12" r="1.5" />
          <circle cx="19" cy="12" r="1.5" />
        </>
      )}
      {variant === "key" && (
        <>
          <circle cx="8" cy="12" r="2" />
          <circle cx="12" cy="12" r="1.4" />
          <circle cx="16" cy="12" r="1.4" />
          <circle cx="19" cy="12" r="1.4" />
          <circle cx="19" cy="15.5" r="1.3" />
        </>
      )}
      {variant === "link" && (
        <>
          <circle cx="6" cy="15" r="1.6" />
          <circle cx="10" cy="11" r="1.4" />
          <circle cx="14" cy="13" r="1.4" />
          <circle cx="18" cy="9" r="1.6" />
        </>
      )}
      {variant === "bot" && (
        <>
          <circle cx="12" cy="6" r="1.4" />
          <circle cx="8" cy="11" r="1.5" />
          <circle cx="16" cy="11" r="1.5" />
          <circle cx="8" cy="16" r="1.3" />
          <circle cx="12" cy="16" r="1.3" />
          <circle cx="16" cy="16" r="1.3" />
        </>
      )}
    </svg>
  );
}
