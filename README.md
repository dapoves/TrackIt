# TrackIt

Aplicación web abierta para el seguimiento y gestión unificada de carteras de inversión repartidas entre múltiples brókers (**Trade Republic, Revolut, Revolut X, Interactive Brokers y Trading 212**), sin muros de pago para métricas avanzadas y con integración de **IA personal** (BYOK dentro de la app + servidor MCP remoto).

## Arquitectura

- **Backend (`backend/`)**: Python 3.12+, FastAPI, SQLAlchemy 2 (async), Alembic y Pydantic v2. Todos los importes y cantidades se manejan con `Decimal` (`NUMERIC(28, 12)`), nunca `float`.
- **Base de datos**: PostgreSQL 16 (Docker Compose en local; listo para Supabase, Neon o VPS en beta/producción).
- **Frontend (`frontend/`)**: React 18, Vite, TypeScript, Tailwind CSS y TanStack Query.
- **Privacidad de extractos**: la carpeta `sample_statements/` y cualquier archivo `.csv`, `.pdf`, `.xlsx` o `.xls` fuera de `backend/tests/fixtures/` están excluidos en `.gitignore`.

Más detalle en [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Privacidad y extractos de muestra

Coloca tus extractos descargados en la subcarpeta correspondiente dentro de `sample_statements/` (consulta [sample_statements/README.md](sample_statements/README.md) para ver los formatos recomendados de cada bróker). **Nunca** se subirán a Git.

## Puesta en marcha local

### 1. Variables de entorno

```bash
cp .env.example .env
```

En PowerShell:

```powershell
Copy-Item .env.example .env
```

### 2. Base de datos PostgreSQL

```bash
docker compose up -d
```

### 3. Backend (FastAPI)

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate
pip install -e ".[dev]"
uvicorn app.main:app --reload --port 8000
```

Endpoints iniciales:
- `GET http://localhost:8000/api/v1/health`
- `GET http://localhost:8000/api/v1/health/db`
- Documentación interactiva: `http://localhost:8000/docs`

Tests del backend:

```bash
pytest
```

### 4. Frontend (React + Vite)

```bash
cd frontend
npm install
npm run dev
```

La interfaz estará disponible en `http://localhost:5173`.

## Hoja de ruta

- **Fase 0 (actual)**: esqueleto del monorepo, PostgreSQL en Docker, contrato base de parsers, configuración de privacidad y shell inicial del dashboard.
- **Fase 1**: análisis de extractos reales de los 5 brókers, esquema completo del Canonical Ledger en PostgreSQL (Alembic), parsers idempotentes con deduplicación y fixtures anonimizados.
- **Fase 2**: motor financiero (FIFO y coste medio, TWR, XIRR/MWR, FX, dividendos y comisiones), caché de precios de mercado y dashboard completo tipo getquin.
- **Fase 3**: copiloto IA integrado (BYOK con Gemini/Claude/OpenAI), servidor MCP remoto por usuario, autenticación/invitaciones para beta con amigos y despliegue.
