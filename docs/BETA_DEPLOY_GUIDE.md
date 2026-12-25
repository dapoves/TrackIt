# Guía de Despliegue — Beta Privada Multiusuario (TrackIt)

Esta guía resume los pasos exactos para abrir TrackIt a tus amigos de forma segura y aislada por usuario.

## 1. Higiene de seguridad previa (importante)

Antes de subir el servicio a Internet:

1. **Rota la contraseña de Supabase PostgreSQL** (Dashboard → *Project Settings → Database → Reset database password*) y actualiza `DATABASE_URL` / `DATABASE_URL_SYNC` en los secretos de producción.
2. **Rota tu clave de Google AI Studio (Gemini)** y vuelve a guardarla desde **Copiloto IA → Claves API**.
3. **Genera claves nuevas para producción**:
   - `SECRET_KEY` (32+ bytes aleatorios)
   - `BYOK_ENCRYPTION_KEY` (Fernet válida):
     ```bash
     python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
     ```
   *(No reutilices las claves de desarrollo local ni subas `.env` o `sample_statements/` a Git.)*

---

## 2. Configurar Supabase Auth

En tu proyecto de Supabase (`Authentication → URL Configuration`):

- **Site URL**: `https://tu-frontend.vercel.app` (o tu dominio definitivo)
- **Redirect URLs**: añade `https://tu-frontend.vercel.app/**` y `http://localhost:5173/**` (para pruebas)
- **Providers → Email**: habilitado (puedes dejar *Confirm email* activado en producción para evitar registros falsos).

Todas las tablas públicas (`portfolios`, `broker_accounts`, `import_batches`, `transactions`, `position_snapshots`, `cash_snapshots`, `merchant_category_rules`, `user_preferences`, `ai_provider_keys`, `ai_conversations`, `ai_messages`, `mcp_tokens`, `beta_invites`, `user_profiles`, `invite_redemptions`) ya tienen **RLS habilitado** y **aislamiento estricto por `owner_id`** en el backend.

---

## 3. Despliegue unificado en Vercel Services (Beta)

TrackIt está configurado para desplegarse como **un solo proyecto de Vercel** usando **Vercel Services** (en **Beta** en todos los planes, `$0/mes` en Hobby):

- **`vercel.json`** define dos servicios en el mismo dominio HTTPS (sin CORS entre frontend y backend):
  - `frontend` (`root: "frontend"`): Vite SPA con rewrite catch-all a `/index.html`.
  - `backend` (`root: "backend"`, `entrypoint: "app.main:app"`): FastAPI sobre **Fluid Compute** (límite de **300 s** en Hobby, **co-ubicado en `cdg1` París** junto a Supabase `eu-west-3`).
- Las rutas `/api/(.*)` se envían al servicio `backend` preservando el prefijo original (`/api/v1/...`).
- **`.vercelignore`** excluye extractos reales (`sample_statements/`, `*.csv`, `*.pdf`, `*.xlsx`, `*.xls`, `*.plain`), `.env`, `.venv/`, tests y cachés para no subir datos privados ni ficheros pesados.
- `backend/app/db/session.py` detecta `VERCEL=1` y usa `NullPool` con `statement_cache_size=0` para evitar fugas de conexiones contra el pooler de Supabase.

### Variables de entorno en Vercel (Production y Preview)

| Variable | Tipo | Valor |
| :--- | :--- | :--- |
| `APP_ENV` | Config | `production` |
| `DEFAULT_BASE_CURRENCY` | Config | `EUR` |
| `AUTH_REQUIRED` | Config | **`true`** |
| `BETA_INVITE_REQUIRED` | Config | **`true`** |
| `ADMIN_EMAILS` | Config | `tu-email@ejemplo.com` |
| `SUPABASE_URL` | Config | `https://<ref>.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | Config | `sb_publishable_...` |
| `VITE_SUPABASE_URL` | Config | `https://<ref>.supabase.co` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Config | `sb_publishable_...` |
| `VITE_API_BASE_URL` | Config | `""` (vacío: mismo dominio `/api/v1/...`) |
| `CORS_ORIGINS` | Config | `https://tu-proyecto.vercel.app` |
| `DATABASE_URL` | Secret | `postgresql+asyncpg://...` (Session Pooler puerto `5432`) |
| `DATABASE_URL_SYNC` | Secret | `postgresql+psycopg://...` (Session Pooler puerto `5432`) |
| `SECRET_KEY` | Secret | aleatorio largo (nuevo para producción) |
| `BYOK_ENCRYPTION_KEY` | Secret | clave Fernet (`BYOK_ENCRYPTION_KEY` actual si ya guardaste claves cifradas) |

*(Alternativa futura para Cloudflare / Cloud Run / Railway: el contenedor `backend/Dockerfile` sigue disponible; ejecuta `alembic upgrade head` al arrancar y levanta Uvicorn en `0.0.0.0:${PORT:-8000}`.)*

### Migraciones, backups y rollback (importante en Vercel)
- **Migraciones**: Vercel Services **no** ejecuta `alembic upgrade head` automáticamente al desplegar. Aplícalas de forma explícita y aditiva **antes** de subir el código que dependa de ellas:
  ```powershell
  Set-Location backend; .\.venv\Scripts\alembic.exe upgrade head
  ```
- **Backups**: antes de migraciones destructivas, saca copia de seguridad con `pg_dump` (o Supabase Pro PITR):
  ```powershell
  pg_dump "$env:DATABASE_URL_SYNC" -Fc -f trackit_backup.dump
  ```
- **Rollback instantáneo**: desde Vercel Dashboard → **Deployments → ... → Promote to Production / Rollback** (o `vercel rollback <url>`).
- **Preview vs Production**: evita que ramas Preview escriban en la misma BD de producción y compartan `BYOK_ENCRYPTION_KEY`. Cuando quieras entorno de pruebas separado, crea un segundo proyecto gratuito en Supabase (el plan Free admite 2 proyectos) y asigna sus credenciales solo al target `Preview` en Vercel.

---

## 4. Primer acceso como administrador y onboarding de amigos

1. Entra en tu URL pública y **crea tu cuenta** con el correo incluido en `ADMIN_EMAILS` (al ser admin no necesitas código de invitación).
2. Ve a **Ajustes e Importaciones**:
   - Verás el aviso **`Datos locales detectados`**. Pulsa **`Vincular a mi cuenta`** (`POST /api/v1/auth/claim-legacy`) para asignar tus carteras, reglas, claves IA y tokens creados en local (`owner_id IS NULL`) a tu `user_id` de Supabase.
   - En **`Invitaciones Beta`**, genera un código `TRK-XXXXXXXX` para cada amigo (opcionalmente restringido por email, con límite de usos y caducidad) y cópialo con un clic.
3. Cada amigo:
   - Crea su cuenta introduciendo el código `TRK-XXXXXXXX`.
   - Tiene su propio espacio completamente aislado (carteras, extractos, categorías de ahorro, preferencias, claves API BYOK cifradas y tokens MCP propios).

*(En desarrollo local, mientras `AUTH_REQUIRED=false`, tu app sigue abriéndose sin pedir login ni interrumpir el servidor MCP de Antigravity.)*

---

## 5. Siguiente paso para MCP web (`gemini.google.com` y `claude.ai`)

Cuando tengas el backend desplegado con **HTTPS público**:

1. **Clientes con Bearer token** (Antigravity, Gemini CLI, Claude Desktop) ya funcionarán al instante cambiando `http://127.0.0.1:8000/api/v1/mcp` por `https://tu-backend-https.ejemplo.com/api/v1/mcp` (cada amigo genera su propio token `tk_mcp_...` en **Copiloto IA → Servidor MCP**, aislado estrictamente por `token_row.owner_id`).
2. **Gemini web (`gemini.google.com` → Apps conectadas) y `claude.ai` web** requieren **OAuth 2.1 con PKCE + metadatos `.well-known` (`oauth-protected-resource` / `oauth-authorization-server`) y DCR (RFC 7591)** apuntando al dominio HTTPS final. Conviene añadir esa capa justo después del despliegue porque las `redirect_uri` e `issuer` dependen del dominio definitivo.
