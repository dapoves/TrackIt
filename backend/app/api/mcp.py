"""Personal remote MCP server (JSON-RPC 2.0 Streamable HTTP) and token management."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import BetaUser, owner_filter
from app.core.security import generate_mcp_token, hash_token
from app.db.session import get_db
from app.models.ai import MCPToken
from app.services.portfolio_tools import TOOL_DEFINITIONS, execute_portfolio_tool

router = APIRouter(prefix="/mcp", tags=["mcp"])

MCP_PROTOCOL_VERSION = "2025-03-26"


class MCPTokenCreatePayload(BaseModel):
    name: str = "Claude / Gemini personal"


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
    row = MCPToken(
        owner_id=user.id,
        name=payload.name.strip()[:120] or "MCP Client",
        token_hash=digest,
        token_hint=hint,
    )
    db.add(row)
    await db.commit()
    return {
        "id": str(row.id),
        "name": row.name,
        "token": raw,  # shown ONCE
        "token_hint": hint,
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
        return JSONResponse(
            {
                "jsonrpc": "2.0",
                "id": rpc_id,
                "result": {"tools": TOOL_DEFINITIONS},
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
