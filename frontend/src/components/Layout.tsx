import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Briefcase,
  Home,
  LogOut,
  Moon,
  PiggyBank,
  Plus,
  Receipt,
  Settings,
  Sparkles,
  Sun,
} from "lucide-react";

export type AppPage = "inicio" | "ahorro" | "cartera" | "impuestos" | "copiloto" | "ajustes";

const PRIMARY_NAV: { id: AppPage; label: string; icon: typeof Home; tag?: string }[] = [
  { id: "inicio", label: "Inicio", icon: Home },
  { id: "ahorro", label: "Ahorro", icon: PiggyBank },
  { id: "cartera", label: "Cartera", icon: Briefcase },
  { id: "impuestos", label: "Impuestos", icon: Receipt },
  { id: "copiloto", label: "Copiloto IA", icon: Sparkles, tag: "F3" },
];

interface LayoutProps {
  activePage: AppPage;
  onNavigate: (page: AppPage) => void;
  onOpenImport: () => void;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  baseCurrency?: string;
  userDisplayName?: string;
  userEmail?: string | null;
  userRole?: "admin" | "member";
  onSignOut?: () => void;
  children: ReactNode;
}

function getInitials(name?: string, email?: string | null): string {
  const source = (name && name !== "Modo local" ? name : email) || "DP";
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return source.slice(0, 2).toUpperCase();
}

export function Layout({
  activePage,
  onNavigate,
  onOpenImport,
  theme,
  onToggleTheme,
  baseCurrency = "EUR",
  userDisplayName,
  userEmail,
  userRole,
  onSignOut,
  children,
}: LayoutProps) {
  const initials = getInitials(userDisplayName, userEmail);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-light-surface-container text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Top Bar (64px) — differentiated flat surface in both themes */}
      <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between border-b border-light-outline-variant bg-light-surface-container-lowest px-4 dark:border-dark-outline-variant dark:bg-dark-surface-container-low md:px-6">
        <button
          type="button"
          onClick={() => onNavigate("inicio")}
          className="flex items-center gap-3 rounded text-left"
        >
          <div className="flex h-7 w-7 items-center justify-center rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary">
            <svg
              className="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              aria-hidden="true"
            >
              <path
                d="M4 17L10 11L14 15L20 7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path d="M16 7H20V11" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
          <span className="font-headline text-title-lg tracking-tight text-light-on-surface dark:text-dark-on-surface">
            TrackIt
          </span>
        </button>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onOpenImport}
            className="inline-flex items-center justify-center gap-2 rounded bg-light-primary px-3.5 py-2 font-label text-label-lg text-light-on-primary transition-opacity duration-state-change hover:opacity-90 dark:bg-dark-primary dark:text-dark-on-primary sm:px-4"
          >
            <Plus className="h-4 w-4" />
            <span>Importar</span>
          </button>

          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label={`Menú de usuario ${initials}`}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-light-outline-variant bg-light-surface-container-high font-label text-label-md text-light-on-surface transition-colors duration-state-change hover:bg-light-surface-container-highest dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface dark:hover:bg-dark-surface-container-highest"
            >
              {initials}
            </button>

            {menuOpen && (
              <div className="absolute right-0 mt-2 w-60 overflow-hidden rounded-2xl border border-light-outline-variant bg-light-surface-container-lowest p-1.5 shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-highest dark:shadow-none">
                <div className="border-b border-light-outline-variant px-3 py-2.5 dark:border-dark-outline-variant">
                  <p className="truncate font-title text-label-lg text-light-on-surface dark:text-dark-on-surface">
                    {userDisplayName || "Mi cuenta"}
                  </p>
                  <p className="truncate text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {userEmail
                      ? `${userEmail}${userRole === "admin" ? " · Admin" : ""}`
                      : "Cartera principal · Beta local"}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onNavigate("ajustes");
                    setMenuOpen(false);
                  }}
                  className="mt-1 flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-label-lg text-light-on-surface transition-colors duration-state-change hover:bg-light-surface-container-low dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
                >
                  <Settings className="h-4 w-4 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                  <span>Ajustes / Importaciones</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onToggleTheme();
                    setMenuOpen(false);
                  }}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-label-lg text-light-on-surface transition-colors duration-state-change hover:bg-light-surface-container-low dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
                >
                  <span className="flex items-center gap-2.5">
                    {theme === "dark" ? (
                      <Sun className="h-4 w-4 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                    ) : (
                      <Moon className="h-4 w-4 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                    )}
                    <span>{theme === "dark" ? "Modo claro" : "Modo oscuro"}</span>
                  </span>
                  <span className="rounded-full bg-light-surface-container-low px-2 py-0.5 font-mono text-mono-sm text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
                    {theme === "dark" ? "Osc." : "Cla."}
                  </span>
                </button>

                {onSignOut && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onSignOut();
                    }}
                    className="mt-0.5 flex w-full items-center gap-2.5 rounded-xl border-t border-light-outline-variant px-3 py-2 text-left text-label-lg text-light-on-surface transition-colors duration-state-change hover:bg-light-loss-container hover:text-light-on-loss-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-loss-container dark:hover:text-dark-on-loss-container"
                  >
                    <LogOut className="h-4 w-4" />
                    <span>Cerrar sesión</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="flex flex-1">
        {/* Desktop Sidebar: compact icon rail (md–lg: 68px), expanded (xl+: 224px) */}
        <aside className="z-20 hidden w-[68px] shrink-0 border-r border-light-outline-variant bg-light-surface-container-lowest p-3 dark:border-dark-outline-variant dark:bg-dark-surface-container-low md:flex md:flex-col md:justify-between xl:w-[224px] xl:p-4">
          <nav
            aria-label="Navegación principal"
            className="sticky top-20 flex flex-col gap-1"
          >
            {PRIMARY_NAV.map(({ id, label, icon: Icon, tag }) => {
              const active = activePage === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-label={label}
                  aria-current={active ? "page" : undefined}
                  onClick={() => onNavigate(id)}
                  className={`group relative flex w-full items-center justify-center rounded px-2 py-2.5 font-label text-label-lg transition-colors duration-state-change xl:justify-between xl:gap-2 xl:px-3 xl:py-2 ${
                    active
                      ? "border border-light-outline-variant bg-light-surface-container-high text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                      : "border border-transparent text-light-on-surface-variant hover:bg-light-surface-container-low hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high/40 dark:hover:text-dark-on-surface"
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Icon className="h-[18px] w-[18px] shrink-0" />
                    <span className="hidden xl:inline">{label}</span>
                  </span>
                  {tag && (
                    <span className="hidden rounded-sm bg-light-surface-container-high px-1.5 py-0.5 font-mono text-mono-sm text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant xl:inline">
                      {tag}
                    </span>
                  )}

                  {/* Floating tooltip shown only in compact icon-rail mode (md–lg) */}
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-full top-1/2 z-40 ml-3 hidden -translate-y-1/2 items-center gap-1.5 whitespace-nowrap rounded-lg border border-light-outline-variant bg-light-surface-container-lowest px-2.5 py-1.5 font-label text-label-md text-light-on-surface opacity-0 shadow-sm transition-opacity duration-state-change group-hover:opacity-100 group-focus-visible:opacity-100 dark:border-dark-outline-variant dark:bg-dark-surface-container-highest dark:text-dark-on-surface dark:shadow-none md:inline-flex xl:hidden"
                  >
                    <span>{label}</span>
                    {tag && (
                      <span className="rounded-sm bg-light-surface-container-low px-1 py-0.5 font-mono text-[10px] leading-none text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
                        {tag}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </nav>

          <div className="sticky bottom-4 mt-8 border-t border-light-outline-variant pt-4 text-center dark:border-dark-outline-variant xl:text-left">
            <p className="hidden font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant xl:block">
              Contabilidad local
            </p>
            <p className="mt-0 font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface xl:mt-1">
              <span className="xl:hidden">{baseCurrency}</span>
              <span className="hidden xl:inline">FIFO · {baseCurrency}</span>
            </p>
          </div>
        </aside>

        {/* Main Content */}
        <main className="mx-auto w-full max-w-[1216px] flex-1 px-4 pb-24 pt-6 md:px-8 md:pb-12 md:pt-8">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Navegación móvil"
        className="fixed bottom-0 left-0 right-0 z-30 flex items-center justify-around border-t border-light-outline-variant bg-light-surface-container-lowest px-2 py-2 dark:border-dark-outline-variant dark:bg-dark-surface-container-low md:hidden"
      >
        {PRIMARY_NAV.map(({ id, label, icon: Icon }) => {
          const active = activePage === id;
          return (
            <button
              key={id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => onNavigate(id)}
              className={`flex flex-col items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-medium transition-colors duration-state-change ${
                active
                  ? "bg-light-surface-container-high text-light-on-surface dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                  : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{label === "Copiloto IA" ? "Copiloto" : label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
