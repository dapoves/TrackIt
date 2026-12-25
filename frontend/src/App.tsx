import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import { Loader2 } from "lucide-react";
import { AssetDetailDrawer } from "./components/AssetDetailDrawer";
import { ImportModal } from "./components/ImportModal";
import { Layout, type AppPage } from "./components/Layout";
import { api, setAuthTokenGetter, type PreferencesResponse } from "./lib/api";
import { supabase } from "./lib/supabase";
import { AhorroPage } from "./pages/AhorroPage";
import { AjustesPage } from "./pages/AjustesPage";
import { AuthPage, InviteGate, ResetPasswordPage } from "./pages/AuthPage";
import { CarteraPage } from "./pages/CarteraPage";
import { CopilotoPage } from "./pages/CopilotoPage";
import { ImpuestosPage } from "./pages/ImpuestosPage";
import { InicioPage } from "./pages/InicioPage";

function isRecoveryUrl(): boolean {
  return (
    window.location.pathname === "/reset-password" ||
    window.location.hash.includes("type=recovery")
  );
}

function extractUrlAuthError(): string | null {
  const hash = window.location.hash.replace(/^#/, "");
  const hashParams = new URLSearchParams(hash);
  const queryParams = new URLSearchParams(window.location.search);
  const raw = hashParams.get("error_description") ?? queryParams.get("error_description");
  return raw ? raw.replace(/\+/g, " ") : null;
}

export default function App() {
  const qc = useQueryClient();
  const [activePage, setActivePage] = useState<AppPage>("inicio");
  const [importOpen, setImportOpen] = useState(false);
  const [importContext, setImportContext] = useState<{
    broker: string | null;
    recommendedFromDate: string | null;
  }>({ broker: null, recommendedFromDate: null });
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [carteraBrokerFilter, setCarteraBrokerFilter] = useState<string>("");
  const [session, setSession] = useState<Session | null>(null);
  const sessionRef = useRef<Session | null>(session);
  sessionRef.current = session;
  const lastUserIdRef = useRef<string | null>(null);
  const [authReady, setAuthReady] = useState(!supabase);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState<boolean>(isRecoveryUrl);
  const [recoveryUrlError, setRecoveryUrlError] = useState<string | null>(extractUrlAuthError);
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    const saved = localStorage.getItem("trackit-theme");
    return saved === "light" ? "light" : "dark";
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    localStorage.setItem("trackit-theme", theme);
  }, [theme]);

  useEffect(() => {
    setAuthTokenGetter(() => sessionRef.current?.access_token ?? null);
    return () => setAuthTokenGetter(null);
  }, []);

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => {
      const nextSession = data.session ?? null;
      sessionRef.current = nextSession;
      lastUserIdRef.current = nextSession?.user?.id ?? null;
      setSession(nextSession);
      setAuthReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === "PASSWORD_RECOVERY") {
        setIsPasswordRecovery(true);
        setRecoveryUrlError(null);
      }
      const nextUserId = nextSession?.user?.id ?? null;
      const userChanged = nextUserId !== lastUserIdRef.current;
      lastUserIdRef.current = nextUserId;
      sessionRef.current = nextSession;
      setSession(nextSession);
      if (userChanged || event === "SIGNED_OUT") {
        qc.clear();
      } else if (
        event === "SIGNED_IN" ||
        event === "TOKEN_REFRESHED" ||
        event === "USER_UPDATED"
      ) {
        void qc.invalidateQueries();
      }
    });
    return () => {
      sub.subscription.unsubscribe();
    };
  }, [qc]);

  const authConfigQ = useQuery({
    queryKey: ["auth-config"],
    queryFn: api.getAuthConfig,
    staleTime: 300_000,
  });

  const authRequired = authConfigQ.data?.auth_required ?? false;
  const inviteRequired = authConfigQ.data?.beta_invite_required ?? true;
  const canQueryMe = authReady && authConfigQ.isSuccess && (!authRequired || Boolean(session));

  const meQ = useQuery({
    queryKey: ["auth-me", session?.user?.id ?? "local"],
    queryFn: api.getAuthMe,
    enabled: canQueryMe,
    staleTime: 60_000,
  });

  const appUnlocked =
    authReady &&
    authConfigQ.isSuccess &&
    (!authRequired || (Boolean(session) && meQ.isSuccess && !meQ.data.needs_invite));

  const prefsQ = useQuery({
    queryKey: ["preferences", session?.user?.id ?? "local"],
    queryFn: api.getPreferences,
    enabled: appUnlocked,
    staleTime: 60_000,
  });

  const prefs: PreferencesResponse = prefsQ.data ?? {
    base_currency: "EUR",
    default_benchmark: "^GSPC",
    theme,
  };

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [activePage]);

  async function handleSavePrefs(patch: Partial<PreferencesResponse>) {
    await api.updatePreferences(patch);
    await qc.invalidateQueries({ queryKey: ["preferences"] });
    await qc.invalidateQueries({ queryKey: ["overview"] });
    await qc.invalidateQueries({ queryKey: ["positions"] });
    await qc.invalidateQueries({ queryKey: ["history"] });
  }

  async function handleSignOut() {
    if (supabase) {
      await supabase.auth.signOut();
    }
    qc.clear();
    setActivePage("inicio");
  }

  function openImportModal(
    broker: string | null = null,
    recommendedFromDate: string | null = null,
  ) {
    setImportContext({ broker, recommendedFromDate });
    setImportOpen(true);
  }

  function handleSelectBrokerFromHome(broker: string) {
    setCarteraBrokerFilter(broker);
    setActivePage("cartera");
  }

  if (!authReady || authConfigQ.isLoading || (authRequired && session && meQ.isLoading)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-light-surface-container text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
        <Loader2 className="h-6 w-6 animate-spin text-light-on-surface-variant dark:text-dark-on-surface-variant" />
      </div>
    );
  }

  // Fail-closed: never enter the app if auth config or profile verification fails
  if (authConfigQ.isError || (authRequired && session && meQ.isError)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-light-surface-container px-4 text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
        <div className="surface-card flex max-w-md flex-col items-center gap-4 p-8 text-center">
          <h1 className="font-headline text-title-lg">
            No se pudo verificar tu sesión
          </h1>
          <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            No se pudo conectar con el servidor de autenticación. Reintenta en unos segundos.
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                void authConfigQ.refetch();
                if (session) void meQ.refetch();
              }}
              className="primary-btn"
            >
              Reintentar
            </button>
            {session && (
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="pill-btn"
              >
                Cerrar sesión
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (authReady && isPasswordRecovery) {
    return (
      <ResetPasswordPage
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === "dark" ? "light" : "dark"))}
        hasSession={Boolean(session)}
        urlError={recoveryUrlError}
        onComplete={() => {
          window.history.replaceState({}, "", "/");
          setIsPasswordRecovery(false);
          setRecoveryUrlError(null);
          void qc.invalidateQueries();
        }}
        onCancel={async () => {
          window.history.replaceState({}, "", "/");
          setIsPasswordRecovery(false);
          setRecoveryUrlError(null);
          await handleSignOut();
        }}
      />
    );
  }

  if (authRequired && !session) {
    return (
      <AuthPage
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === "dark" ? "light" : "dark"))}
        inviteRequired={inviteRequired}
      />
    );
  }

  if (authRequired && meQ.data?.needs_invite) {
    return (
      <InviteGate
        email={meQ.data.email}
        onRedeemed={async () => {
          await qc.invalidateQueries({ queryKey: ["auth-me"] });
          await qc.invalidateQueries();
        }}
        onSignOut={handleSignOut}
      />
    );
  }

  const me = meQ.data;

  return (
    <Layout
      activePage={activePage}
      onNavigate={(p) => {
        if (p !== "cartera") setCarteraBrokerFilter("");
        setActivePage(p);
      }}
      onOpenImport={() => openImportModal()}
      theme={theme}
      baseCurrency={prefs.base_currency}
      userDisplayName={me?.display_name}
      userEmail={me?.email}
      userRole={me?.role}
      onSignOut={authRequired && session ? () => void handleSignOut() : undefined}
      onToggleTheme={() => setTheme((prev) => (prev === "dark" ? "light" : "dark"))}
    >
      {activePage === "inicio" && (
        <InicioPage
          baseCurrency={prefs.base_currency}
          defaultBenchmark=""
          theme={theme}
          onSelectBroker={handleSelectBrokerFromHome}
          onNavigateSavings={() => setActivePage("ahorro")}
          onNavigateConnections={() => setActivePage("ajustes")}
          onOpenImport={() => openImportModal()}
        />
      )}
      {activePage === "ahorro" && <AhorroPage baseCurrency={prefs.base_currency} theme={theme} />}
      {activePage === "cartera" && (
        <CarteraPage
          key={carteraBrokerFilter || "all"}
          baseCurrency={prefs.base_currency}
          theme={theme}
          initialBroker={carteraBrokerFilter}
          onOpenAsset={setSelectedAssetId}
        />
      )}
      {activePage === "impuestos" && (
        <ImpuestosPage baseCurrency={prefs.base_currency} theme={theme} />
      )}
      {activePage === "copiloto" && <CopilotoPage baseCurrency={prefs.base_currency} />}
      {activePage === "ajustes" && (
        <AjustesPage
          prefs={prefs}
          onSavePrefs={handleSavePrefs}
          isAdmin={me?.role === "admin"}
          legacyUnclaimedCount={me?.legacy_unclaimed_count ?? 0}
          onClaimedLegacy={async () => {
            await qc.invalidateQueries({ queryKey: ["auth-me"] });
          }}
          onOpenImport={(broker, fromDate) =>
            openImportModal(broker ?? null, fromDate ?? null)
          }
        />
      )}

      <ImportModal
        open={importOpen}
        focusBroker={importContext.broker}
        recommendedFromDate={importContext.recommendedFromDate}
        theme={theme}
        onClose={() => {
          setImportOpen(false);
          setImportContext({ broker: null, recommendedFromDate: null });
        }}
      />
      <AssetDetailDrawer
        assetId={selectedAssetId}
        baseCurrency={prefs.base_currency}
        theme={theme}
        onClose={() => setSelectedAssetId(null)}
      />
    </Layout>
  );
}
