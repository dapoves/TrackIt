import uuid

from fastapi.testclient import TestClient

from app.core import auth as auth_mod
from app.core.config import get_settings
from app.main import app

client = TestClient(app)


def test_owner_filter_handles_local_null_and_user_uuid() -> None:
    from app.models.portfolio import Portfolio

    null_expr = str(auth_mod.owner_filter(Portfolio.owner_id, None))
    assert "IS NULL" in null_expr

    uid = uuid.uuid4()
    eq_expr = str(auth_mod.owner_filter(Portfolio.owner_id, uid))
    assert "portfolios.owner_id =" in eq_expr


def test_auth_config_is_public(monkeypatch) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "auth_required", False)
    monkeypatch.setattr(settings, "beta_invite_required", True)

    resp = client.get("/api/v1/auth/config")
    assert resp.status_code == 200
    body = resp.json()
    assert body["auth_required"] is False
    assert body["beta_invite_required"] is True


def test_auth_required_blocks_unauthenticated_requests(monkeypatch) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "auth_required", True)

    for path in (
        "/api/v1/auth/me",
        "/api/v1/analytics/overview",
        "/api/v1/imports",
        "/api/v1/ai/keys",
        "/api/v1/mcp/tokens",
        "/api/v1/invites",
        "/api/v1/preferences",
        "/api/v1/savings/summary",
        "/api/v1/portfolios/summary",
    ):
        resp = client.get(path)
        assert resp.status_code == 401, f"{path} returned {resp.status_code}"

    # /auth/config stays public even when auth_required=True
    assert client.get("/api/v1/auth/config").status_code == 200


def test_admin_and_beta_guards_reject_uninvited_member(monkeypatch) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "auth_required", True)
    monkeypatch.setattr(settings, "beta_invite_required", True)
    monkeypatch.setattr(settings, "admin_emails", "admin@trackit.local")

    fake_member = auth_mod.AuthenticatedUser(
        id=uuid.uuid4(),
        email="friend@example.com",
        is_local_dev=False,
    )

    async def override_user() -> auth_mod.AuthenticatedUser:
        return fake_member

    async def fake_resolve(_db, _user):
        return "member", False

    monkeypatch.setattr(auth_mod, "resolve_user_role", fake_resolve)
    app.dependency_overrides[auth_mod.get_current_user] = override_user
    try:
        r_beta = client.get("/api/v1/analytics/overview")
        assert r_beta.status_code == 403
        assert r_beta.json()["detail"] == "INVITE_REQUIRED"

        r_admin = client.get("/api/v1/invites")
        assert r_admin.status_code == 403

        r_claim = client.post("/api/v1/auth/claim-legacy")
        assert r_claim.status_code == 403
    finally:
        app.dependency_overrides.pop(auth_mod.get_current_user, None)


def test_is_admin_email_matches_case_insensitively(monkeypatch) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "admin_emails", "Owner@TrackIt.app, cofounder@trackit.app")
    assert auth_mod.is_admin_email("owner@trackit.app") is True
    assert auth_mod.is_admin_email("COFOUNDER@TRACKIT.APP") is True
    assert auth_mod.is_admin_email("stranger@trackit.app") is False
    assert auth_mod.is_admin_email(None) is False
