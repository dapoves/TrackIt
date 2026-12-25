"""Personal remote MCP server (JSON-RPC 2.0 Streamable HTTP) and token management."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import BetaUser, owner_filter
from app.core.security import (
    DEFAULT_MCP_SCOPES,
    check_rate_limit,
    generate_mcp_token,
    hash_token,
)
from app.db.session import get_db
from app.models.ai import MCPToken
from app.services.portfolio_tools import TOOL_DEFINITIONS, execute_portfolio_tool

router = APIRouter(prefix="/mcp", tags=["mcp"])

MCP_PROTOCOL_VERSION = "2025-03-26"

TOOL_SCOPE_MAP: dict[str, str] = {
    "get_portfolio_overview": "read:portfolio",
    "get_positions": "read:portfolio",
    "get_position_detail": "read:portfolio",
    "get_realized_sales": "read:portfolio",
    "get_income_and_fees": "read:portfolio",
    "get_diversification": "read:portfolio",
    "get_reconciliation": "read:portfolio",
    "get_savings_summary": "read:savings",
    "export_portfolio_context": "export",
}


class MCPTokenCreatePayload(BaseModel):
    name: str = "Claude / Gemini personal"
    expires_in_days: int = Field(default=90, ge=1, le=365)
    scopes: list[str] | None = None


@router.get("/tokens")
async def list_mcp_tokens(
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
) -> dict[str, Any]:
    rows = (
        await db.execute(
            select(MCPToken)
            .where(owner_filter(MCPToken.owner_id, user.id))
            .order_by(MCPToken.created_at.desc())
        )
    ).scalars().all()
    return {
        "tokens": [
            {
                "id": str(t.id),
                "name": t.name,
                "token_hint": t.token_hint,
                "scopes": t.scopes or DEFAULT_MCP_SCOPES,
                "expires_at": t.expires_at.isoformat() if t.expires_at else None,
                "is_revoked": t.revoked_at is not None,
                "last_used_at": t.last_used_at.isoformat() if t.last_used_at else None,
                "created_at": t.created_at.isoformat(),
            }
            for t in rows
        ]
    }


@router.post("/tokens", status_code=status.HTTP_201_CREATED)
async def create_mcp_token(
    payload: MCPTokenCreatePayload,
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
) -> dict[str, Any]:
    """Create a revocable MCP Bearer token (plaintext returned ONCE)."""
    raw, digest, hint = generate_mcp_token()
    allowed = set(DEFAULT_MCP_SCOPES)
    clean_scopes = (
        [s for s in payload.scopes if s in allowed] if payload.scopes else list(DEFAULT_MCP_SCOPES)
    )
    if not clean_scopes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Select at least one valid MCP scope.",
        )
    expires_at = datetime.now(UTC) + timedelta(days=payload.expires_in_days)
    row = MCPToken(
        owner_id=user.id,
        name=payload.name.strip()[:120] or "MCP Client",
        token_hash=digest,
        token_hint=hint,
        scopes=clean_scopes,
        expires_at=expires_at,
    )
    db.add(row)
    await db.commit()
    return {
        "id": str(row.id),
        "name": row.name,
        "token": raw,  # shown ONCE
        "token_hint": hint,
        "scopes": clean_scopes,
        "expires_at": expires_at.isoformat(),
        "endpoint": "/api/v1/mcp",
    }


@router.delete("/tokens/{token_id}")
async def revoke_mcp_token(
    token_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
) -> dict[str, str]:
    row = (
        await db.execute(
            select(MCPToken).where(
                MCPToken.id == token_id,
                owner_filter(MCPToken.owner_id, user.id),
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Token not found.")
    row.revoked_at = datetime.now(UTC)
    await db.commit()
    return {"status": "revoked", "id": str(token_id)}


async def _authenticate_mcp_token(db: AsyncSession, authorization: str | None) -> MCPToken:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing MCP Bearer token.",
        )
    raw = authorization.split(" ", 1)[1].strip()
    if not raw.startswith("tk_mcp_"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid MCP token format.",
        )
    digest = hash_token(raw)
    row = (
        await db.execute(
            select(MCPToken).where(
                MCPToken.token_hash == digest,
                MCPToken.revoked_at.is_(None),
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="MCP token is invalid or revoked.",
        )
    if row.expires_at and row.expires_at < datetime.now(UTC):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="MCP token has expired.",
        )
    row.last_used_at = datetime.now(UTC)
    await db.commit()
    return row


@router.post("", response_model=None)
async def mcp_jsonrpc_endpoint(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    authorization: Annotated[str | None, Header()] = None,
) -> Response:
    """Remote MCP Server endpoint over JSON-RPC 2.0 (Streamable HTTP)."""
    token_row = await _authenticate_mcp_token(db, authorization)
    check_rate_limit(f"mcp:{token_row.id}", limit=60, window_sec=60.0)
    token_scopes = set(token_row.scopes or DEFAULT_MCP_SCOPES)

    try:
        body = await request.json()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid JSON-RPC payload: {exc}",
        ) from exc

    rpc_id = body.get("id")
    method = str(body.get("method") or "")
    params = body.get("params") or {}

    if method == "initialize":
        return JSONResponse(
            {
                "jsonrpc": "2.0",
                "id": rpc_id,
                "result": {
                    "protocolVersion": MCP_PROTOCOL_VERSION,
                    "capabilities": {"tools": {}},
                    "serverInfo": {"name": "trackit-portfolio-mcp", "version": "0.3.0"},
                },
            }
        )

    if method.startswith("notifications/") or "id" not in body:
        return Response(status_code=status.HTTP_202_ACCEPTED)

    if method == "ping":
        return JSONResponse({"jsonrpc": "2.0", "id": rpc_id, "result": {}})

    if method == "tools/list":
        visible_tools = [
            t
            for t in TOOL_DEFINITIONS
            if TOOL_SCOPE_MAP.get(t["name"], "read:portfolio") in token_scopes
        ]
        return JSONResponse(
            {
                "jsonrpc": "2.0",
                "id": rpc_id,
                "result": {"tools": visible_tools},
            }
        )

    if method == "tools/call":
        tool_name = str(params.get("name") or "")
        arguments = params.get("arguments") or {}
        if not any(t["name"] == tool_name for t in TOOL_DEFINITIONS):
            return JSONResponse(
                {
                    "jsonrpc": "2.0",
                    "id": rpc_id,
                    "error": {"code": -32602, "message": f"Unknown tool: {tool_name}"},
                }
            )
        required_scope = TOOL_SCOPE_MAP.get(tool_name, "read:portfolio")
        if required_scope not in token_scopes:
            return JSONResponse(
                {
                    "jsonrpc": "2.0",
                    "id": rpc_id,
                    "error": {
                        "code": -32603,
                        "message": f"Token missing required scope: {required_scope}",
                    },
                }
            )
        data = await execute_portfolio_tool(
            db, tool_name, arguments, owner_id=token_row.owner_id
        )
        text = (
            data.get("markdown", "")
            if tool_name == "export_portfolio_context" and data.get("format") == "markdown"
            else json.dumps(data, ensure_ascii=False, indent=2)
        )
        return JSONResponse(
            {
                "jsonrpc": "2.0",
                "id": rpc_id,
                "result": {
                    "content": [{"type": "text", "text": text}],
                    "isError": False,
                },
            }
        )

    return JSONResponse(
        {
            "jsonrpc": "2.0",
            "id": rpc_id,
            "error": {"code": -32601, "message": f"Method not found: {method}"},
        }
    )
