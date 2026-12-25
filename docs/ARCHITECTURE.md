# Arquitectura de TrackIt

Documento de referencia arquitectónica para TrackIt, diseñado para escalar desde uso personal en local hasta beta privada con amigos y apertura al público general.

## 1. Stack y principios

| Capa | Tecnología | Motivo |
| :--- | :--- | :--- |
| Backend | Python 3.12+ · FastAPI · Pydantic v2 | Excelente ecosistema para parseo CSV/PDF bancario, cálculos financieros exactos y servidor MCP |
| ORM / Migraciones | SQLAlchemy 2 (async) · Alembic | Consultas asíncronas limpias, tipos explícitos y migraciones reproducibles |
| Base de datos | PostgreSQL 16 (`asyncpg` / `psycopg`) | Estándar sólido en local (Docker) y fácil migración a Supabase, Neon o VPS |
| Frontend | React 18 · Vite · TypeScript · Tailwind CSS · TanStack Query | Interfaz rápida, tipada y mantenible para visualizaciones tipo getquin |

### Regla estricta de precisión financiera
- En Python se utiliza siempre `decimal.Decimal` para cantidades, precios, comisiones, impuestos y tipos de cambio.
- En PostgreSQL las columnas numéricas financieras usarán `NUMERIC(28, 12)` para soportar sin errores tanto acciones fraccionadas como criptomonedas de muchos decimales.
- Nunca se emplea `float` en cálculos de contabilidad, coste base o P&L.

## 2. Canonical Ledger (Modelo de datos unificado)

Cada bróker exporta estructuras, zonas horarias y nomenclaturas distintas. Todos los parsers traducen al contrato común definido en `backend/app/parsers/base.py` (`ParsedTransaction` / `ParseResult`) antes de persistir en el libro mayor unificado:

- **`portfolios`**: carteras lógicas del usuario (por ejemplo, personal, jubilación, cripto) con divisa base configurable (`EUR` por defecto) y vista consolidada global.
- **`broker_accounts`**: conexión de cada cuenta real de bróker (`trade_republic`, `revolut`, `revolut_x`, `interactive_brokers`, `trading212`) con una cartera.
- **`assets`**: catálogo unificado de acciones, ETFs, criptomonedas, materias primas, bonos y efectivo.
  - **Asset Resolver**: reconcilia equivalencias entre **ISIN** (Trade Republic, Trading 212), **tickers/exchanges** (Interactive Brokers) y **símbolos** (Revolut, Revolut X).
- **`transactions`**: movimientos normalizados (`BUY`, `SELL`, `DIVIDEND`, `INTEREST`, `DEPOSIT`, `WITHDRAWAL`, `FEE`, `TAX`, `FX_CONVERSION`, `STAKING_REWARD`, `TRANSFER_IN`, `TRANSFER_OUT`, `SPLIT`, `CORPORATE_ACTION`), siempre con `executed_at` en UTC, divisa original, tipo de cambio y metadatos crudos para trazabilidad.
  - **Idempotencia (100% sin duplicados)**: cada transacción calcula un `fingerprint` SHA-256 determinista a partir de `(broker, external_id)` o, si no existe identificador externo, de la tupla canónica normalizada `(broker, executed_at_utc, tx_type, isin|ticker, quantity, unit_price, gross_amount, fee, tax_withheld, currency)`. Re-importar extractos con rangos solapados no duplica movimientos.
- **`import_batches`**: auditoría de cada archivo importado (filas creadas, duplicadas, omitidas, advertencias) con soporte para deshacer un lote completo.
- **`price_history` y `fx_rates`**: caché local diaria de cotizaciones y tipos de cambio (BCE / FX) para carga instantánea de históricos y gráficos.

## 3. Motor analítico (sin paywalls)

Todas las métricas estarán disponibles para todos los usuarios:

- **Contabilidad dual**:
  - **FIFO** (lote a lote, base para control fiscal de plusvalías y minusvalías).
  - **Coste Medio Ponderado**.
- **Desglose real de P&L**: beneficio realizado, no realizado y separación entre **rendimiento del activo** y **efecto divisa (FX)**.
- **Rentabilidad**:
  - **TWR (Time-Weighted Return)**: comparable directamente frente a benchmarks (S&P 500, MSCI World, BTC, etc.).
  - **MWR / XIRR (Money-Weighted Return)**: rentabilidad real ponderada por los flujos de caja del usuario.
- **Dividendos, intereses y comisiones**: bruto, retenciones en origen, neto, *yield on cost*, calendario mensual/anual y comparativa de comisiones por bróker.
- **Diversificación y riesgo**: exposición por clase de activo, bróker, divisa, sector, país y peso individual.

## 4. Integración de IA (doble vía)

Las suscripciones web personales (Claude Pro, Gemini Advanced) no ofrecen un OAuth estándar para consumo directo desde aplicaciones externas, por lo que TrackIt ofrecerá dos vías complementarias (más exportación manual):

1. **Copiloto IA dentro de TrackIt (BYOK — Bring Your Own Key)**:
   - El usuario guarda su propia API key (Gemini, Anthropic Claude u OpenAI-compatible).
   - La clave se almacena cifrada con Fernet (`BYOK_ENCRYPTION_KEY`) en base de datos.
   - El modelo accede mediante *tool calling* de solo lectura a posiciones, lotes FIFO, rendimiento, dividendos, comisiones y exposición.
2. **Servidor MCP personal (Model Context Protocol)**:
   - Endpoint MCP remoto sobre Streamable HTTP autenticado por usuario (token revocable).
   - Permite conectar directamente Claude (Claude.ai / Claude Desktop), clientes compatibles con Gemini/MCP u otras herramientas a la cartera en vivo.
3. **Exportación de contexto**: generación bajo demanda de un resumen en Markdown/JSON listo para pegar en cualquier chat web.

## 5. Hoja de ruta por fases

- **Fase 0 — Base y privacidad**: estructura `backend/` y `frontend/`, Docker PostgreSQL, contrato de parsers (`BaseBrokerParser` / `ParsedTransaction`), `.gitignore` financiero y carpetas privadas `sample_statements/`.
- **Fase 1 — Parsers reales + Ledger**: inspección de extractos reales en `sample_statements/`, modelos SQLAlchemy y migración inicial Alembic, implementación de los 5 parsers, endpoints de importación y tests con fixtures anonimizados.
- **Fase 2 — Motor financiero, precios y Dashboard**: FIFO/coste medio, TWR/XIRR, caché de precios/FX y UI completa con gráficos interactivos.
- **Fase 3 — IA (BYOK + MCP) y Beta multiusuario**: autenticación, invitaciones, cifrado de API keys, servidor MCP remoto, endurecimiento de seguridad y despliegue.
