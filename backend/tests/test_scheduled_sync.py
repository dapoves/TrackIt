"""Unit tests for scheduled broker sync eligibility and Vercel Schedules registration."""

from datetime import UTC, datetime, timedelta

from vercel.schedules import get_registered_schedules

import app.schedules  # noqa: F401
from app.models.connection import BrokerConnection
from app.services.scheduled_sync import is_connection_due_for_sync


def _make_conn(**overrides: object) -> BrokerConnection:
    defaults: dict[str, object] = {
        "broker": "trading212",
        "sync_mode": "api_official",
        "schedule": "daily",
        "enabled": True,
        "credentials_encrypted": "encrypted_stub",
        "pending_sync_ref": None,
        "last_synced_at": None,
    }
    defaults.update(overrides)
    return BrokerConnection(**defaults)


def test_schedules_module_registers_two_daily_jobs() -> None:
    registered = get_registered_schedules()
    names = {r.name for r in registered}
    assert "morning-kickoff" in names
    assert "morning-collect" in names
    assert len(registered) == 2


def test_manual_or_disabled_or_no_creds_never_due() -> None:
    now = datetime(2026, 12, 26, 6, 0, tzinfo=UTC)
    assert not is_connection_due_for_sync(_make_conn(schedule="manual"), now)
    assert not is_connection_due_for_sync(_make_conn(enabled=False), now)
    assert not is_connection_due_for_sync(_make_conn(credentials_encrypted=None), now)
    assert not is_connection_due_for_sync(_make_conn(sync_mode="manual"), now)


def test_pending_export_always_runs_to_collect_report() -> None:
    now = datetime(2026, 12, 26, 7, 0, tzinfo=UTC)
    conn = _make_conn(
        schedule="weekly",
        pending_sync_ref="123456",
        last_synced_at=now - timedelta(hours=1),
    )
    assert is_connection_due_for_sync(conn, now)


def test_daily_and_weekly_intervals_respect_jitter_headroom() -> None:
    now = datetime(2026, 12, 26, 6, 0, tzinfo=UTC)
    assert is_connection_due_for_sync(_make_conn(last_synced_at=None), now)
    assert not is_connection_due_for_sync(
        _make_conn(schedule="daily", last_synced_at=now - timedelta(hours=10)), now
    )
    assert is_connection_due_for_sync(
        _make_conn(schedule="daily", last_synced_at=now - timedelta(hours=21)), now
    )
    assert not is_connection_due_for_sync(
        _make_conn(schedule="weekly", last_synced_at=now - timedelta(days=3)), now
    )
    assert is_connection_due_for_sync(
        _make_conn(schedule="weekly", last_synced_at=now - timedelta(days=7)), now
    )
