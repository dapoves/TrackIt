from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.core.security import (
    decrypt_secret,
    encrypt_secret,
    generate_invite_code,
    generate_mcp_token,
    hash_token,
    mask_secret,
)
from app.main import app
from app.services.portfolio_tools import TOOL_DEFINITIONS

client = TestClient(app)


def test_fernet_roundtrip_and_masking(monkeypatch) -> None:
    key = Fernet.generate_key().decode()
    settings = get_settings()
    monkeypatch.setattr(settings, "byok_encryption_key", key)

    secret = "sk-test-super-secret-value-9876"
    encrypted = encrypt_secret(secret)
    assert encrypted != secret
    assert secret not in encrypted
    assert decrypt_secret(encrypted) == secret
    assert mask_secret(secret) == "••••9876"
    assert mask_secret("ab") == "••••"


def test_mcp_token_and_invite_code_generation() -> None:
    raw, digest, hint = generate_mcp_token()
    assert raw.startswith("tk_mcp_")
    assert digest == hash_token(raw)
    assert raw not in hint
    assert len(digest) == 64

    code = generate_invite_code()
    assert code.startswith("TRK-")
    assert len(code) == 12


def test_ai_providers_endpoint_lists_gemini_claude_openai() -> None:
    resp = client.get("/api/v1/ai/providers")
    assert resp.status_code == 200
    ids = {p["id"] for p in resp.json()["providers"]}
    assert ids == {"gemini", "anthropic", "openai"}


def test_mcp_endpoint_rejects_missing_or_invalid_token() -> None:
    resp_missing = client.post(
        "/api/v1/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
    )
    assert resp_missing.status_code == 401

    resp_bad = client.post(
        "/api/v1/mcp",
        headers={"Authorization": "Bearer not_a_valid_token"},
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
    )
    assert resp_bad.status_code == 401


def test_portfolio_tools_catalog_integrity() -> None:
    names = [t["name"] for t in TOOL_DEFINITIONS]
    assert len(names) == len(set(names))
    assert "get_portfolio_overview" in names
    assert "get_positions" in names
    assert "export_portfolio_context" in names
