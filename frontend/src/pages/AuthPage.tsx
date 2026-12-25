import { useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, KeyRound, Loader2, LogOut, Moon, Sun } from "lucide-react";
import { api } from "../lib/api";
import { supabase } from "../lib/supabase";

interface AuthPageProps {
  theme: "dark" | "light";
  onToggleTheme: () => void;
  inviteRequired: boolean;
}

export function AuthPage({ theme, onToggleTheme, inviteRequired }: AuthPageProps) {
  const [mode, setMode] = useState<"signin" | "signup" | "forgot">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!supabase) {
      setError("Supabase Auth no está configurado en el frontend.");
      return;
    }

    setLoading(true);
    try {
      if (mode === "signin") {
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (signInErr) throw signInErr;
      } else if (mode === "forgot") {
        const { error: resetErr } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: `${window.location.origin}/reset-password`,
        });
        if (resetErr) throw resetErr;
        setNotice(
          "Si existe una cuenta con ese correo, recibirás un enlace de recuperación en unos segundos. Revisa también la carpeta de spam.",
        );
      } else {
        const cleanCode = inviteCode.trim().toUpperCase();
        if (inviteRequired && cleanCode) {
          const validation = await api.validateInvite(cleanCode);
          if (!validation.valid) {
            throw new Error(validation.reason || "Código de invitación inválido.");
          }
          localStorage.setItem("trackit-pending-invite", cleanCode);
        } else {
          localStorage.removeItem("trackit-pending-invite");
        }
        if (displayName.trim()) {
          localStorage.setItem("trackit-pending-name", displayName.trim());
        }

        const { data, error: signUpErr } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { display_name: displayName.trim() || undefined },
          },
        });
        if (signUpErr) throw signUpErr;

        if (!data.session) {
          setNotice(
            "Revisa tu correo electrónico para confirmar tu cuenta. Después inicia sesión para activar tu acceso beta.",
          );
          setMode("signin");
        }
      }
    } catch (err) {
      const raw = err instanceof Error ? err.message : "Error de autenticación.";
      const msg =
        raw === "Invalid login credentials" ? "Correo o contraseña incorrectos." : raw;
      setError(msg);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-light-surface-container px-4 py-12 text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      <button
        type="button"
        onClick={onToggleTheme}
        aria-label="Cambiar tema"
        className="pill-btn fixed right-5 top-5 inline-flex items-center gap-1.5"
      >
        {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
        <span>{theme === "dark" ? "Claro" : "Oscuro"}</span>
      </button>

      <div className="surface-card w-full max-w-md p-8">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary">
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
          <div>
            <h1 className="font-headline text-title-lg tracking-tight text-light-on-surface dark:text-dark-on-surface">
              TrackIt
            </h1>
            <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Beta privada · Acceso por invitación
            </p>
          </div>
        </div>

        {mode === "forgot" ? (
          <div className="mb-6">
            <h2 className="font-headline text-title-md text-light-on-surface dark:text-dark-on-surface">
              Recuperar contraseña
            </h2>
            <p className="mt-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Introduce el correo de tu cuenta y te enviaremos un enlace para elegir una nueva
              contraseña.
            </p>
          </div>
        ) : (
          <div className="mb-6 flex gap-1.5 rounded-full bg-light-surface-container-low p-1 dark:bg-dark-surface-container-high">
            <button
              type="button"
              onClick={() => {
                setMode("signin");
                setError(null);
                setNotice(null);
              }}
              className={`flex-1 ${mode === "signin" ? "pill-btn-active" : "pill-btn bg-transparent"}`}
            >
              Iniciar sesión
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("signup");
                setError(null);
                setNotice(null);
              }}
              className={`flex-1 ${mode === "signup" ? "pill-btn-active" : "pill-btn bg-transparent"}`}
            >
              Crear cuenta
            </button>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-4">
          {mode === "signup" && (
            <>
              <label className="block text-body-sm">
                <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Nombre o alias
                </span>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Tu nombre"
                  className="mt-1.5 w-full rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3.5 py-2.5 text-body-md text-light-on-surface outline-none focus:ring-2 focus:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface dark:focus:ring-dark-primary"
                />
              </label>

              {inviteRequired && (
                <label className="block text-body-sm">
                  <span className="flex items-center gap-1.5 text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    <KeyRound className="h-3.5 w-3.5" />
                    Código de invitación beta
                  </span>
                  <input
                    type="text"
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                    placeholder="TRK-XXXXXXXX (opcional solo para admin)"
                    className="mt-1.5 w-full rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3.5 py-2.5 font-mono text-body-md uppercase tracking-wider text-light-on-surface outline-none focus:ring-2 focus:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface dark:focus:ring-dark-primary"
                  />
                </label>
              )}
            </>
          )}

          <label className="block text-body-sm">
            <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Correo electrónico
            </span>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="tu@email.com"
              className="mt-1.5 w-full rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3.5 py-2.5 text-body-md text-light-on-surface outline-none focus:ring-2 focus:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface dark:focus:ring-dark-primary"
            />
          </label>

          {mode !== "forgot" && (
            <label className="block text-body-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Contraseña
                </span>
                {mode === "signin" && (
                  <button
                    type="button"
                    onClick={() => {
                      setMode("forgot");
                      setError(null);
                      setNotice(null);
                    }}
                    className="text-body-sm text-light-on-surface-variant underline-offset-4 transition-colors hover:text-light-on-surface hover:underline dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface"
                  >
                    ¿Has olvidado tu contraseña?
                  </button>
                )}
              </div>
              <input
                type="password"
                required
                minLength={6}
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="mt-1.5 w-full rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3.5 py-2.5 text-body-md text-light-on-surface outline-none focus:ring-2 focus:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface dark:focus:ring-dark-primary"
              />
            </label>
          )}

          {error && (
            <p className="flex items-start gap-2 rounded-xl bg-light-loss-container px-3 py-2 text-body-sm text-light-on-loss-container dark:bg-dark-loss-container dark:text-dark-on-loss-container">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </p>
          )}

          {notice && (
            <p className="flex items-start gap-2 rounded-xl bg-light-surface-container-low px-3 py-2 text-body-sm text-light-on-surface dark:bg-dark-surface-container-high dark:text-dark-on-surface">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{notice}</span>
            </p>
          )}

          <button type="submit" disabled={loading} className="primary-btn mt-2 w-full py-2.5">
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>
              {mode === "signin"
                ? "Entrar a TrackIt"
                : mode === "forgot"
                  ? "Enviar enlace de recuperación"
                  : "Crear cuenta"}
            </span>
          </button>

          {mode === "forgot" && (
            <button
              type="button"
              onClick={() => {
                setMode("signin");
                setError(null);
                setNotice(null);
              }}
              className="pill-btn w-full py-2"
            >
              Volver a iniciar sesión
            </button>
          )}
        </form>
      </div>
    </div>
  );
}

interface ResetPasswordPageProps {
  theme: "dark" | "light";
  onToggleTheme: () => void;
  hasSession: boolean;
  urlError: string | null;
  onComplete: () => void;
  onCancel: () => Promise<void>;
}

export function ResetPasswordPage({
  theme,
  onToggleTheme,
  hasSession,
  urlError,
  onComplete,
  onCancel,
}: ResetPasswordPageProps) {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!supabase) {
      setError("Supabase Auth no está configurado en el frontend.");
      return;
    }
    if (password.length < 6) {
      setError("La contraseña debe tener al menos 6 caracteres.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Las contraseñas no coinciden.");
      return;
    }

    setLoading(true);
    try {
      const { error: updateErr } = await supabase.auth.updateUser({ password });
      if (updateErr) throw updateErr;
      setDone(true);
      onComplete();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "No se pudo actualizar la contraseña.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  }

  const invalidLink = Boolean(urlError) || !hasSession;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-light-surface-container px-4 py-12 text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      <button
        type="button"
        onClick={onToggleTheme}
        aria-label="Cambiar tema"
        className="pill-btn fixed right-5 top-5 inline-flex items-center gap-1.5"
      >
        {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
        <span>{theme === "dark" ? "Claro" : "Oscuro"}</span>
      </button>

      <div className="surface-card w-full max-w-md p-8">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary">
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
          <div>
            <h1 className="font-headline text-title-lg tracking-tight text-light-on-surface dark:text-dark-on-surface">
              Nueva contraseña
            </h1>
            <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              TrackIt · Recuperación de cuenta
            </p>
          </div>
        </div>

        {invalidLink ? (
          <div className="flex flex-col gap-4">
            <p className="flex items-start gap-2 rounded-xl bg-light-loss-container px-3 py-2.5 text-body-sm text-light-on-loss-container dark:bg-dark-loss-container dark:text-dark-on-loss-container">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {urlError ||
                  "El enlace de recuperación ha expirado o no es válido. Solicita uno nuevo desde Iniciar sesión."}
              </span>
            </p>
            <button
              type="button"
              onClick={() => void onCancel()}
              className="primary-btn w-full py-2.5"
            >
              Volver a iniciar sesión
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-4">
            <label className="block text-body-sm">
              <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Nueva contraseña
              </span>
              <input
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="mt-1.5 w-full rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3.5 py-2.5 text-body-md text-light-on-surface outline-none focus:ring-2 focus:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface dark:focus:ring-dark-primary"
              />
            </label>

            <label className="block text-body-sm">
              <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Confirmar nueva contraseña
              </span>
              <input
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="••••••••"
                className="mt-1.5 w-full rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3.5 py-2.5 text-body-md text-light-on-surface outline-none focus:ring-2 focus:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface dark:focus:ring-dark-primary"
              />
            </label>

            {error && (
              <p className="flex items-start gap-2 rounded-xl bg-light-loss-container px-3 py-2 text-body-sm text-light-on-loss-container dark:bg-dark-loss-container dark:text-dark-on-loss-container">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </p>
            )}

            {done && (
              <p className="flex items-start gap-2 rounded-xl bg-light-surface-container-low px-3 py-2 text-body-sm text-light-on-surface dark:bg-dark-surface-container-high dark:text-dark-on-surface">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <span>Contraseña actualizada correctamente.</span>
              </p>
            )}

            <button type="submit" disabled={loading || done} className="primary-btn mt-2 w-full py-2.5">
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>Guardar nueva contraseña</span>
            </button>

            <button
              type="button"
              onClick={() => void onCancel()}
              className="pill-btn w-full py-2"
            >
              Cancelar y volver
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

interface InviteGateProps {
  email: string | null;
  onRedeemed: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

export function InviteGate({ email, onRedeemed, onSignOut }: InviteGateProps) {
  const [code, setCode] = useState(() => localStorage.getItem("trackit-pending-invite") ?? "");
  const [displayName, setDisplayName] = useState(
    () => localStorage.getItem("trackit-pending-name") ?? "",
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleRedeem(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await api.redeemInvite(code.trim().toUpperCase(), displayName.trim() || undefined);
      localStorage.removeItem("trackit-pending-invite");
      localStorage.removeItem("trackit-pending-name");
      await onRedeemed();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "No se pudo canjear el código.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-light-surface-container px-4 py-12 text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      <div className="surface-card w-full max-w-md p-8">
        <h1 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
          Activar acceso beta
        </h1>
        <p className="mt-1.5 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Has iniciado sesión como <span className="font-mono">{email ?? "usuario"}</span>.
          Introduce tu código de invitación para crear tu espacio privado.
        </p>

        <form onSubmit={(e) => void handleRedeem(e)} className="mt-6 flex flex-col gap-4">
          <label className="block text-body-sm">
            <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Código de invitación
            </span>
            <input
              type="text"
              required
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="TRK-XXXXXXXX"
              className="mt-1.5 w-full rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3.5 py-2.5 font-mono text-body-md uppercase tracking-wider text-light-on-surface outline-none focus:ring-2 focus:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface dark:focus:ring-dark-primary"
            />
          </label>

          <label className="block text-body-sm">
            <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Nombre para mostrar (opcional)
            </span>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Tu nombre"
              className="mt-1.5 w-full rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3.5 py-2.5 text-body-md text-light-on-surface outline-none focus:ring-2 focus:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface dark:focus:ring-dark-primary"
            />
          </label>

          {error && (
            <p className="flex items-start gap-2 rounded-xl bg-light-loss-container px-3 py-2 text-body-sm text-light-on-loss-container dark:bg-dark-loss-container dark:text-dark-on-loss-container">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </p>
          )}

          <button type="submit" disabled={loading} className="primary-btn w-full py-2.5">
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>Canjear y entrar</span>
          </button>

          <button
            type="button"
            onClick={() => void onSignOut()}
            className="pill-btn inline-flex items-center justify-center gap-2 py-2"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Cerrar sesión</span>
          </button>
        </form>
      </div>
    </div>
  );
}
