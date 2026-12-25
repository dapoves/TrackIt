"""Unit tests for Trading 212 read-only API sync helpers and legacy CSV headers."""

import base64

import pytest
from cryptography.fernet import Fernet

from app.core.config import get_settings
from app.parsers.trading212 import Trading212Parser
from app.services.trading212_sync import (
    _find_report,
    _validate_download_url,
    build_basic_auth_header,
    pack_trading212_credentials,
    unpack_trading212_credentials,
)


def test_basic_auth_header_encoding() -> None:
    hdr = build_basic_auth_header("my_key", "my_secret")
    assert hdr.startswith("Basic ")
    decoded = base64.b64decode(hdr.removeprefix("Basic ")).decode("ascii")
    assert decoded == "my_key:my_secret"


def test_credentials_encrypt_decrypt_roundtrip(monkeypatch: pytest.MonkeyPatch) -> None:
    test_key = Fernet.generate_key().decode("utf-8")
    monkeypatch.setenv("BYOK_ENCRYPTION_KEY", test_key)
    get_settings.cache_clear()
    try:
        ct, hint = pack_trading212_credentials("key_123456abcd", "sec_topsecret", "live")
        assert "key_123456abcd" not in ct
        assert "sec_topsecret" not in ct
        assert "sec_topsecret" not in hint
        assert "abcd" in hint
        assert "Live" in hint

        api_key, api_secret, env = unpack_trading212_credentials(ct)
        assert api_key == "key_123456abcd"
        assert api_secret == "sec_topsecret"
        assert env == "live"
    finally:
        get_settings.cache_clear()


def test_find_report_matches_string_and_int_id() -> None:
    payload = [
        {"reportId": 101, "status": "Processing"},
        {"reportId": 202, "status": "Finished", "downloadLink": "https://example.com/r.csv"},
    ]
    assert _find_report(payload, 202)["status"] == "Finished"
    assert _find_report(payload, 999) is None
    assert _find_report({}, 101) is None


@pytest.mark.parametrize(
    "bad_url",
    [
        "http://live.trading212.com/file.csv",
        "https://localhost/file.csv",
        "https://127.0.0.1/file.csv",
        "https://169.254.169.254/latest/meta-data/",
        "https://user:pass@example.com/file.csv",
    ],
)
def test_validate_download_url_blocks_ssrf(bad_url: str) -> None:
    with pytest.raises(ValueError):
        _validate_download_url(bad_url)


def test_trading212_parser_accepts_legacy_headers() -> None:
    csv_bytes = (
        b"Action,Time,ISIN,Ticker,Name,No. of shares,Price / share,"
        b"Currency (Price / share),Exchange rate,Total,Currency (Total),ID\n"
        b"Market buy,2026-12-01 10:15:00,US0378331005,AAPL,Apple Inc.,"
        b"1.5,200.00,USD,1.10,272.73,EUR,T212_ORD_1\n"
    )
    parser = Trading212Parser()
    assert parser.can_parse("trading212_api.csv", csv_bytes)
    res = parser.parse(csv_bytes, "trading212_api.csv")
    assert len(res.transactions) == 1
    tx = res.transactions[0]
    assert tx.ticker == "AAPL"
    assert str(tx.gross_amount) == "272.73"
    assert tx.currency == "EUR"
    assert tx.external_id == "T212_ORD_1"
