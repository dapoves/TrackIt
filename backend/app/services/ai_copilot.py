"""BYOK multi-provider AI Copilot runner (Gemini, Anthropic Claude, OpenAI-compatible).

Uses the user's decrypted personal API key with automatic read-only tool calling
against the TrackIt portfolio tool registry.
"""

from __future__ import annotations

import json
import uuid
from typing import Any

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import validate_byok_base_url
from app.services.portfolio_tools import TOOL_DEFINITIONS, execute_portfolio_tool

SYSTEM_PROMPT = (
    "You are TrackIt Copilot, a precise personal portfolio and savings analyst. "
    "Always use the provided read-only tools to fetch real portfolio data before answering "
    "numeric questions about holdings, returns, FX impact, taxes (FIFO), dividends, fees, "
    "or savings. Reply clearly and concisely in the same language as the user (usually Spanish). "
    "Remind the user that tax calculations are informative estimates, not legal tax advice."
)

PROVIDER_CATALOG: list[dict[str, Any]] = [
    {
        "id": "gemini",
        "name": "Google Gemini (AI Studio)",
        "default_model": "gemini-3.5-flash-lite",
        "models": ["gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.8-flash"],
    },
    {
        "id": "anthropic",
        "name": "Anthropic Claude",
        "default_model": "claude-sonnet-4-6",
        "models": ["claude-sonnet-4-6", "claude-haiku-4-5", "claude-opus-4-6"],
    },
    {
        "id": "openai",
        "name": "OpenAI / Compatible",
        "default_model": "gpt-4.1-mini",
        "models": ["gpt-4.1-mini", "gpt-4.1", "gpt-4o-mini"],
    },
]

MAX_TOOL_ROUNDS = 5


async def run_copilot_turn(
    db: AsyncSession,
    *,
    provider: str,
    api_key: str,
    model: str,
    history: list[dict[str, str]],
    base_url: str | None = None,
    owner_id: uuid.UUID | None = None,
) -> tuple[str, list[dict[str, Any]]]:
    """Execute one assistant turn with up to MAX_TOOL_ROUNDS of read-only tool calls."""
    prov = provider.lower()
    if prov == "gemini":
        return await _run_gemini(db, api_key, model, history, owner_id=owner_id)
    if prov == "anthropic":
        return await _run_anthropic(db, api_key, model, history, owner_id=owner_id)
    if prov == "openai":
        return await _run_openai(db, api_key, model, history, base_url=base_url, owner_id=owner_id)
    raise ValueError(f"Unsupported AI provider: {provider!r}")


async def _run_gemini(
    db: AsyncSession,
    api_key: str,
    model: str,
    history: list[dict[str, str]],
    owner_id: uuid.UUID | None = None,
) -> tuple[str, list[dict[str, Any]]]:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    declarations = [
        {
            "name": t["name"],
            "description": t["description"],
            "parameters": t["inputSchema"],
        }
        for t in TOOL_DEFINITIONS
    ]
    contents: list[dict[str, Any]] = [
        {
            "role": "user" if m["role"] == "user" else "model",
            "parts": [{"text": m["content"]}],
        }
        for m in history
    ]
    tool_log: list[dict[str, Any]] = []

    async with httpx.AsyncClient(timeout=45.0) as client:
        for _ in range(MAX_TOOL_ROUNDS):
            payload: dict[str, Any] = {
                "system_instruction": {"parts": [{"text": SYSTEM_PROMPT}]},
                "contents": contents,
                "tools": [{"functionDeclarations": declarations}],
            }
            resp = await client.post(url, headers={"x-goog-api-key": api_key}, json=payload)
            if resp.status_code == 503 and model != "gemini-3.5-flash-lite":
                fallback_url = (
                    "https://generativelanguage.googleapis.com/v1beta/models/"
                    "gemini-3.5-flash-lite:generateContent"
                )
                resp = await client.post(
                    fallback_url, headers={"x-goog-api-key": api_key}, json=payload
                )
            if resp.status_code >= 400:
                raise RuntimeError(f"Gemini API error ({resp.status_code}): {resp.text[:300]}")

            data = resp.json()
            candidates = data.get("candidates") or []
            if not candidates:
                raise RuntimeError("Gemini returned no candidates.")
            parts = candidates[0].get("content", {}).get("parts") or []
            fn_calls = [p["functionCall"] for p in parts if "functionCall" in p]

            if not fn_calls:
                text = "".join(p.get("text", "") for p in parts).strip()
                return text or "(Sin respuesta de texto)", tool_log

            contents.append({"role": "model", "parts": parts})
            fn_responses: list[dict[str, Any]] = []
            for fc in fn_calls:
                name = str(fc.get("name") or "")
                args = fc.get("args") or {}
                result = await execute_portfolio_tool(db, name, args, owner_id=owner_id)
                tool_log.append({"tool": name, "args": args})
                fn_responses.append(
                    {
                        "functionResponse": {
                            "name": name,
                            "response": {"result": result},
                        }
                    }
                )
            contents.append({"role": "user", "parts": fn_responses})

    return "Se alcanzó el límite máximo de llamadas a herramientas.", tool_log


async def _run_anthropic(
    db: AsyncSession,
    api_key: str,
    model: str,
    history: list[dict[str, str]],
    owner_id: uuid.UUID | None = None,
) -> tuple[str, list[dict[str, Any]]]:
    url = "https://api.anthropic.com/v1/messages"
    tools = [
        {
            "name": t["name"],
            "description": t["description"],
            "input_schema": t["inputSchema"],
        }
        for t in TOOL_DEFINITIONS
    ]
    messages: list[dict[str, Any]] = [
        {"role": m["role"], "content": m["content"]} for m in history
    ]
    tool_log: list[dict[str, Any]] = []
    headers = {
        "x-api-key": api_key,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
    }

    async with httpx.AsyncClient(timeout=45.0) as client:
        for _ in range(MAX_TOOL_ROUNDS):
            payload = {
                "model": model,
                "max_tokens": 1500,
                "system": SYSTEM_PROMPT,
                "messages": messages,
                "tools": tools,
            }
            resp = await client.post(url, headers=headers, json=payload)
            if resp.status_code >= 400:
                raise RuntimeError(f"Anthropic API error ({resp.status_code}): {resp.text[:300]}")

            data = resp.json()
            blocks = data.get("content") or []
            tool_uses = [b for b in blocks if b.get("type") == "tool_use"]

            if not tool_uses:
                text = "\n".join(
                    b.get("text", "") for b in blocks if b.get("type") == "text"
                ).strip()
                return text or "(Sin respuesta de texto)", tool_log

            messages.append({"role": "assistant", "content": blocks})
            tool_results = []
            for tu in tool_uses:
                name = str(tu.get("name") or "")
                args = tu.get("input") or {}
                result = await execute_portfolio_tool(db, name, args, owner_id=owner_id)
                tool_log.append({"tool": name, "args": args})
                tool_results.append(
                    {
                        "type": "tool_result",
                        "tool_use_id": tu["id"],
                        "content": json.dumps(result, ensure_ascii=False),
                    }
                )
            messages.append({"role": "user", "content": tool_results})

    return "Se alcanzó el límite máximo de llamadas a herramientas.", tool_log


async def _run_openai(
    db: AsyncSession,
    api_key: str,
    model: str,
    history: list[dict[str, str]],
    base_url: str | None = None,
    owner_id: uuid.UUID | None = None,
) -> tuple[str, list[dict[str, Any]]]:
    raw_base = (base_url or "https://api.openai.com/v1").strip()
    safe_base = validate_byok_base_url(raw_base)
    endpoint = f"{safe_base}/chat/completions"
    tools = [
        {
            "type": "function",
            "function": {
                "name": t["name"],
                "description": t["description"],
                "parameters": t["inputSchema"],
            },
        }
        for t in TOOL_DEFINITIONS
    ]
    messages: list[dict[str, Any]] = [
        {"role": "system", "content": SYSTEM_PROMPT},
        *[{"role": m["role"], "content": m["content"]} for m in history],
    ]
    tool_log: list[dict[str, Any]] = []
    headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}

    async with httpx.AsyncClient(timeout=45.0, follow_redirects=False) as client:
        for _ in range(MAX_TOOL_ROUNDS):
            payload = {"model": model, "messages": messages, "tools": tools}
            resp = await client.post(endpoint, headers=headers, json=payload)
            if resp.status_code >= 400:
                raise RuntimeError(f"OpenAI API error ({resp.status_code}): {resp.text[:300]}")

            data = resp.json()
            msg = (data.get("choices") or [{}])[0].get("message") or {}
            tool_calls = msg.get("tool_calls") or []
            if not tool_calls:
                return str(msg.get("content") or "(Sin respuesta de texto)").strip(), tool_log

            messages.append(msg)
            for tc in tool_calls:
                fn = tc.get("function") or {}
                name = str(fn.get("name") or "")
                raw_args = fn.get("arguments") or "{}"
                args = json.loads(raw_args) if isinstance(raw_args, str) else raw_args
                result = await execute_portfolio_tool(db, name, args, owner_id=owner_id)
                tool_log.append({"tool": name, "args": args})
                messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": tc["id"],
                        "content": json.dumps(result, ensure_ascii=False),
                    }
                )

    return "Se alcanzó el límite máximo de llamadas a herramientas.", tool_log
