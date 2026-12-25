"""Trading 212 Public API (read-only) client and idempotent CSV sync service."""

from __future__ import annotations

import base64
import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

import httpx
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import owner_filter
from app.core.security import decrypt_secret, encrypt_secret, mask_secret, validate_byok_base_url
from app.models.connection import BrokerConnection
from app.models.portfolio import BrokerAccount, Portfolio
from app.models.transaction import Transaction
from app.parsers.base import BrokerType
from app.services.importer import commit_statement

Trading212Env = Literal["live", "demo"]

BASE_URLS: dict[str, str] = {
    "live": "https://live.trading212.com",
    "demo": "https://demo.trading212.com",
}

MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024  # 25 MB
MAX_EXPORT_DAYS = 364
OVERLAP_DAYS = 3
DEFAULT_RETRY_AFTER_SEC = 35


class Trading212RateLimitError(ValueError):
    """Raised when Trading 212 returns HTTP 429, carrying exact wait seconds."""

    def __init__(self, message: str, retry_after_sec: int = DEFAULT_RETRY_AFTER_SEC) -> None:
        super().__init__(message)
        self.retry_after_sec = retry_after_sec


def _parse_retry_after_sec(resp: httpx.Response, fallback: int = DEFAULT_RETRY_AFTER_SEC) -> int:
    raw_reset = resp.headers.get("x-ratelimit-reset")
    if raw_reset:
        try:
            reset_ts = float(raw_reset)
            wait = int(reset_ts - datetime.now(UTC).timestamp()) + 1
            if 1 <= wait <= 300:
                return wait
        except ValueError:
            pass
    raw_retry = resp.headers.get("retry-after")
    if raw_retry:
        try:
            wait = int(float(raw_retry))
            if 1 <= wait <= 300:
                return wait
        except ValueError:
            pass
    return fallback


def build_basic_auth_header(api_key: str, api_secret: str) -> str:
    raw = f"{api_key.strip()}:{api_secret.strip()}".encode()
    encoded = base64.b64encode(raw).decode("ascii")
    return f"Basic {encoded}"


def pack_trading212_credentials(
    api_key: str, api_secret: str, environment: Trading212Env
) -> tuple[str, str]:
    """Return (encrypted_payload, safe_hint) for storage in broker_connections."""
    payload = json.dumps(
        {
            "api_key": api_key.strip(),
            "api_secret": api_secret.strip(),
            "environment": environment,
        }
    )
    env_label = "Live" if environment == "live" else "Demo"
    hint = f"{mask_secret(api_key)} · {env_label}"
    return encrypt_secret(payload), hint


def unpack_trading212_credentials(ciphertext: str) -> tuple[str, str, Trading212Env]:
    """Decrypt and parse stored Trading 212 credentials."""
    raw = decrypt_secret(ciphertext)
    data = json.loads(raw)
    api_key = str(data.get("api_key") or "").strip()
    api_secret = str(data.get("api_secret") or "").strip()
    env = str(data.get("environment") or "live").lower()
    if not api_key or not api_secret:
        raise ValueError("Credenciales de Trading 212 incompletas.")
    environment: Trading212Env = "demo" if env == "demo" else "live"
    return api_key, api_secret, environment


def _handle_api_error(resp: httpx.Response, context: str) -> None:
    if resp.status_code in (401, 403):
        raise ValueError(
            "Trading 212 rechazó la clave o faltan permisos de solo lectura "
            "(activa Account data, History y Portfolio en Ajustes → API)."
        )
    if resp.status_code == 429:
        wait_sec = _parse_retry_after_sec(resp)
        raise Trading212RateLimitError(
            f"Trading 212 pide esperar {wait_sec} s antes de volver a consultar el extracto.",
            retry_after_sec=wait_sec,
        )
    if resp.status_code >= 400:
        raise ValueError(f"Error de Trading 212 al {context} (HTTP {resp.status_code}).")


async def verify_trading212_credentials(
    api_key: str,
    api_secret: str,
    environment: Trading212Env = "live",
) -> dict[str, Any]:
    """Call GET /api/v0/equity/account/summary to verify read-only API access."""
    base_url = BASE_URLS[environment]
    headers = {"Authorization": build_basic_auth_header(api_key, api_secret)}
    async with httpx.AsyncClient(timeout=15.0, follow_redirects=False) as client:
        resp = await client.get(f"{base_url}/api/v0/equity/account/summary", headers=headers)
    _handle_api_error(resp, "verificar la cuenta")
    try:
        return resp.json()
    except ValueError as exc:
        raise ValueError("Respuesta inesperada de Trading 212 al verificar la cuenta.") from exc


def _validate_download_url(url: str) -> str:
    """Validate Trading 212 CSV downloadLink strictly (https + public IP)."""
    return validate_byok_base_url(url)


async def _download_csv_limited(url: str) -> bytes:
    """Download CSV from Trading 212's signed link with SSRF check and 25 MB cap."""
    current_url = _validate_download_url(url)
    async with httpx.AsyncClient(timeout=30.0, follow_redirects=False) as client:
        for _ in range(3):
            async with client.stream("GET", current_url) as resp:
                if resp.status_code in (301, 302, 303, 307, 308):
                    loc = resp.headers.get("location")
                    if not loc:
                        raise ValueError(
                            "Redirección inválida al descargar el extracto de Trading 212."
                        )
                    current_url = _validate_download_url(loc)
                    continue
                if resp.status_code >= 400:
                    raise ValueError(
                        "No se pudo descargar el extracto de Trading 212 "
                        f"(HTTP {resp.status_code})."
                    )
                buf = bytearray()
                async for chunk in resp.aiter_bytes(chunk_size=65536):
                    buf.extend(chunk)
                    if len(buf) > MAX_DOWNLOAD_BYTES:
                        raise ValueError("El extracto descargado supera el límite de 25 MB.")
                return bytes(buf)
    raise ValueError("Demasiadas redirecciones al descargar el extracto de Trading 212.")


def _find_report(exports_payload: Any, report_id: int) -> dict[str, Any] | None:
    if not isinstance(exports_payload, list):
        return None
    for item in exports_payload:
        if isinstance(item, dict) and str(item.get("reportId")) == str(report_id):
            return item
    return None


async def _latest_t212_tx_time(db: AsyncSession, owner_id: uuid.UUID | None) -> datetime | None:
    stmt = (
        select(func.max(Transaction.executed_at))
        .join(BrokerAccount, BrokerAccount.id == Transaction.broker_account_id)
        .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
        .where(
            owner_filter(Portfolio.owner_id, owner_id),
            BrokerAccount.broker == BrokerType.TRADING_212.value,
        )
    )
    dt = (await db.execute(stmt)).scalar_one_or_none()
    if dt is None:
        return None
    return dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt.astimezone(UTC)


async def sync_trading212_connection(
    db: AsyncSession,
    conn: BrokerConnection,
    owner_id: uuid.UUID | None,
) -> dict[str, Any]:
    """Pull Trading 212 CSV history via official API and commit idempotently."""
    if not conn.credentials_encrypted:
        raise ValueError("No hay una clave API de Trading 212 conectada.")

    api_key, api_secret, environment = unpack_trading212_credentials(conn.credentials_encrypted)
    base_url = BASE_URLS[environment]
    headers = {"Authorization": build_basic_auth_header(api_key, api_secret)}

    now = datetime.now(UTC)
    extra_warnings: list[str] = []

    async with httpx.AsyncClient(timeout=20.0, follow_redirects=False) as client:
        # 1. Verify credentials and grab live account summary (lightweight endpoint)
        summary_resp = await client.get(
            f"{base_url}/api/v0/equity/account/summary", headers=headers
        )
        _handle_api_error(summary_resp, "consultar el resumen de cuenta")
        account_summary = summary_resp.json()

        # 2. If an export is already queued, check GET /history/exports EXACTLY ONCE
        #    (Trading 212 enforces ~1 req / 30–60s on this endpoint).
        download_link: str | None = None
        last_report_status = "Queued"
        report_id: int | None = None

        if conn.pending_sync_ref and conn.pending_sync_ref.isdigit():
            pending_id = int(conn.pending_sync_ref)
            list_resp = await client.get(
                f"{base_url}/api/v0/equity/history/exports", headers=headers
            )
            _handle_api_error(list_resp, "consultar el estado del extracto")
            existing = _find_report(list_resp.json(), pending_id)
            if existing:
                last_report_status = str(existing.get("status") or "")
                if last_report_status == "Finished" and existing.get("downloadLink"):
                    download_link = str(existing["downloadLink"])
                    report_id = pending_id
                elif last_report_status in ("Queued", "Processing", "Running"):
                    retry_sec = _parse_retry_after_sec(list_resp, fallback=35)
                    conn.last_status = "processing"
                    conn.last_error = None
                    await db.commit()
                    return {
                        "status": "processing",
                        "broker": BrokerType.TRADING_212.value,
                        "pending_report_id": str(pending_id),
                        "report_status": last_report_status,
                        "retry_after_sec": retry_sec,
                        "message": (
                            f"Trading 212 sigue preparando el extracto ({last_report_status}). "
                            f"Pulsa «Recoger extracto» en {retry_sec} s."
                        ),
                        "account_summary": account_summary,
                    }
                else:
                    conn.pending_sync_ref = None
            else:
                conn.pending_sync_ref = None

        # 3. No valid pending report -> queue a new CSV export and return immediately
        #    so we never burn Trading 212's /history/exports rate limit polling in a loop.
        if download_link is None:
            last_tx_dt = await _latest_t212_tx_time(db, owner_id)
            earliest_allowed = now - timedelta(days=MAX_EXPORT_DAYS)
            if last_tx_dt is not None:
                candidate_from = last_tx_dt - timedelta(days=OVERLAP_DAYS)
                time_from = max(candidate_from, earliest_allowed)
                if candidate_from < earliest_allowed:
                    extra_warnings.append(
                        "Trading 212 permite exportar hasta 365 días por solicitud. "
                        "Se ha sincronizado el último año."
                    )
            else:
                time_from = earliest_allowed
                extra_warnings.append(
                    "Primera sincronización vía API: Trading 212 devuelve los últimos 365 días. "
                    "Si tienes historial anterior, puedes subir esos CSV manualmente."
                )

            payload = {
                "dataIncluded": {
                    "includeDividends": True,
                    "includeInterest": True,
                    "includeOrders": True,
                    "includeTransactions": True,
                },
                "timeFrom": time_from.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "timeTo": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
            }
            create_resp = await client.post(
                f"{base_url}/api/v0/equity/history/exports",
                headers=headers,
                json=payload,
            )
            _handle_api_error(create_resp, "solicitar el extracto histórico")
            created = create_resp.json()
            raw_rid = created.get("reportId") if isinstance(created, dict) else None
            if raw_rid is None:
                raise ValueError("Trading 212 no devolvió un reportId al solicitar el extracto.")
            report_id = int(raw_rid)
            retry_sec = _parse_retry_after_sec(create_resp, fallback=35)
            conn.pending_sync_ref = str(report_id)
            conn.last_status = "processing"
            conn.last_error = None
            await db.commit()
            return {
                "status": "processing",
                "broker": BrokerType.TRADING_212.value,
                "pending_report_id": str(report_id),
                "report_status": "Queued",
                "retry_after_sec": retry_sec,
                "message": (
                    f"Extracto solicitado a Trading 212. "
                    f"Espera {retry_sec} s y pulsa «Recoger extracto»."
                ),
                "account_summary": account_summary,
            }

    # 4. Download CSV safely and commit via existing idempotent pipeline
    csv_bytes = await _download_csv_limited(download_link)
    filename = f"trading212_api_{now.strftime('%Y%m%d_%H%M')}.csv"
    result = await commit_statement(
        db,
        filename=filename,
        content=csv_bytes,
        broker_override=BrokerType.TRADING_212,
        include_banking=True,
        skip_overlapping_revolut_crypto=True,
        owner_id=owner_id,
    )

    conn.pending_sync_ref = None
    conn.last_synced_at = datetime.now(UTC)
    conn.last_status = "completed"
    conn.last_error = None
    await db.commit()

    warnings = list(result.get("warnings") or []) + extra_warnings
    return {
        "status": "completed",
        "broker": BrokerType.TRADING_212.value,
        "inserted_count": result.get("inserted_count", 0),
        "duplicate_count": result.get("duplicate_count", 0),
        "skipped_count": result.get("skipped_count", 0),
        "warnings": warnings,
        "account_summary": account_summary,
        "last_synced_at": conn.last_synced_at.isoformat(),
    }
