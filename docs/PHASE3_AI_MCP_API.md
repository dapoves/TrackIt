# Fase 3 — Contrato API: Copiloto IA (BYOK), Servidor MCP y Beta

> **Nota de coordinación**: Todo el backend de la Fase 3 está desplegado y activo sin modificar los archivos de diseño del frontend, para evitar conflictos con la sesión paralela de rediseño UI/UX.

## 1. Copiloto IA integrado (BYOK)

Las API keys de los usuarios se guardan **cifradas con Fernet** (`BYOK_ENCRYPTION_KEY`) en la tabla `ai_provider_keys` (RLS habilitado). Nunca se devuelven en texto plano.

| Método | Endpoint | Descripción |
| :--- | :--- | :--- |
| `GET` | `/api/v1/ai/providers` | Catálogo de proveedores (`gemini`, `anthropic`, `openai`) y modelos recomendados (`gemini-3.6-flash`, `claude-sonnet-4-6`, `gpt-4.1-mini`...) |
| `GET` | `/api/v1/ai/keys` | Proveedores configurados con pista enmascarada (`••••a1b2`) |
| `PUT` | `/api/v1/ai/keys` | `{ provider, api_key, default_model?, base_url? }` — cifra y guarda la clave |
| `DELETE` | `/api/v1/ai/keys/{provider}` | Elimina la clave guardada |
| `GET` | `/api/v1/ai/conversations` | Lista de conversaciones ordenadas por fecha |
| `POST` | `/api/v1/ai/conversations` | `{ title, provider, model? }` |
| `GET` | `/api/v1/ai/conversations/{id}` | Historial completo con `tool_calls_log` |
| `DELETE` | `/api/v1/ai/conversations/{id}` | Elimina la conversación y sus mensajes |
| `POST` | `/api/v1/ai/conversations/{id}/messages` | `{ content }` — ejecuta turno del modelo con *tool calling* automático de solo lectura |
| `GET` | `/api/v1/ai/export-context?format=markdown\|json` | Snapshot completo listo para pegar en cualquier chat web (sin API key) |

## 2. Servidor MCP personal (Streamable HTTP)

Tokens revocables prefijados con `tk_mcp_...` almacenados únicamente como hash **SHA-256** (`mcp_tokens`).

| Método | Endpoint | Descripción |
| :--- | :--- | :--- |
| `GET` | `/api/v1/mcp/tokens` | Lista tokens activos y revocados (solo `token_hint`) |
| `POST` | `/api/v1/mcp/tokens` | `{ name }` — devuelve `token` en texto plano **una sola vez** |
| `DELETE` | `/api/v1/mcp/tokens/{id}` | Revoca el token |
| `POST` | `/api/v1/mcp` | Endpoint JSON-RPC 2.0 (`initialize`, `tools/list`, `tools/call`) autenticado con `Authorization: Bearer tk_mcp_...` |

### Herramientas read-only expuestas (compartidas entre BYOK y MCP)
1. `get_portfolio_overview`
2. `get_positions` (`fifo` / `avg`, filtro por clase/bróker)
3. `get_position_detail` (por ticker, ISIN, UUID o nombre parcial)
4. `get_realized_sales` (por año fiscal)
5. `get_income_and_fees`
6. `get_diversification`
7. `get_savings_summary`
8. `get_reconciliation`
9. `export_portfolio_context` (`markdown` / `json`)

### Ejemplo de configuración para Claude Desktop / clientes MCP
```json
{
  "mcpServers": {
    "trackit": {
      "url": "http://127.0.0.1:8000/api/v1/mcp",
      "headers": {
        "Authorization": "Bearer tk_mcp_TU_TOKEN"
      }
    }
  }
}
```

## 3. Invitaciones Beta y Supabase Auth opcional

- **`AUTH_REQUIRED=false`** por defecto en desarrollo local (para no romper el frontend actual).
- Al pasar a beta con amigos: activar **`AUTH_REQUIRED=true`** en `.env` para exigir JWT válido de Supabase Auth (`Authorization: Bearer ...`) en los endpoints protegidos (`app/core/auth.py`).

| Método | Endpoint | Descripción |
| :--- | :--- | :--- |
| `GET` | `/api/v1/invites` | Lista invitaciones beta |
| `POST` | `/api/v1/invites` | `{ email?, note?, max_uses=1, expires_in_days=30 }` → genera código `TRK-XXXXXXXX` |
| `POST` | `/api/v1/invites/validate` | `{ code }` → comprueba validez, caducidad y usos restantes |
| `DELETE` | `/api/v1/invites/{id}` | Desactiva una invitación |
