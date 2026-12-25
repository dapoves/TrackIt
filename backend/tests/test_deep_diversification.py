"""Unit tests for deep diversification (sectors, countries/regions, ETF look-through)."""

import uuid
from decimal import Decimal
from types import SimpleNamespace

from app.models.asset import Asset
from app.services.analytics import compute_deep_diversification
from app.services.market_data import normalize_yahoo_sector


def _make_asset(
    *,
    name: str,
    asset_class: str,
    ticker: str | None = None,
    market_symbol: str | None = None,
    sector: str | None = None,
    country: str | None = None,
    sector_weights: dict[str, float] | None = None,
    top_holdings: list[dict[str, object]] | None = None,
) -> Asset:
    return Asset(
        id=uuid.uuid4(),
        name=name,
        asset_class=asset_class,
        ticker=ticker,
        market_symbol=market_symbol,
        currency="USD",
        sector=sector,
        country=country,
        sector_weights=sector_weights,
        top_holdings=top_holdings,
    )


def _pos(asset: Asset, mv: str) -> SimpleNamespace:
    return SimpleNamespace(asset_id=str(asset.id), market_value_base=Decimal(mv))


def test_normalize_yahoo_sector_handles_snake_and_title_case() -> None:
    assert normalize_yahoo_sector("realestate") == "Real Estate"
    assert normalize_yahoo_sector("financial_services") == "Financial Services"
    assert normalize_yahoo_sector("Technology") == "Technology"
    assert normalize_yahoo_sector("communication_services") == "Communication Services"
    assert normalize_yahoo_sector(None) is None


def test_etf_sector_lookthrough_and_partial_unclassified() -> None:
    etf = _make_asset(
        name="World ETF",
        asset_class="ETF",
        sector_weights={"Technology": 0.4, "Financial Services": 0.2},
    )
    res = compute_deep_diversification(
        [_pos(etf, "1000")],
        {str(etf.id): etf},
        Decimal("1000"),
    )
    sectors = {x["key"]: x["value"] for x in res["by_sector"]}
    assert sectors["Technology"] == "400.00"
    assert sectors["Financial Services"] == "200.00"
    assert sectors["Unclassified"] == "400.00"
    assert res["coverage"]["sector_pct"] == "60.00"


def test_direct_and_etf_overlap_merging_and_regions() -> None:
    nvda = _make_asset(
        name="NVIDIA",
        asset_class="STOCK",
        ticker="NVDA",
        market_symbol="NVDA",
        sector="Technology",
        country="United States",
    )
    asml = _make_asset(
        name="ASML",
        asset_class="STOCK",
        ticker="ASML",
        market_symbol="ASML.AS",
        sector="Technology",
        country="Netherlands",
    )
    btc = _make_asset(name="Bitcoin", asset_class="CRYPTO", ticker="BTC")
    etf = _make_asset(
        name="All-World ETF",
        asset_class="ETF",
        sector_weights={"Technology": 0.5, "Healthcare": 0.5},
        top_holdings=[
            {"symbol": "NVDA", "name": "NVIDIA Corp", "weight": 0.1},
            {"symbol": "ASML.AS", "name": "ASML Holding", "weight": 0.05},
        ],
    )
    assets = {str(a.id): a for a in (nvda, asml, btc, etf)}
    positions = [_pos(nvda, "500"), _pos(asml, "200"), _pos(btc, "300"), _pos(etf, "1000")]
    res = compute_deep_diversification(positions, assets, Decimal("2000"))

    lt = {r["key"]: r for r in res["lookthrough_holdings"]}
    # NVDA: 500 direct + 100 via ETF = 600 (30%)
    assert lt["NVDA"]["direct_value"] == "500.00"
    assert lt["NVDA"]["etf_value"] == "100.00"
    assert lt["NVDA"]["total_value"] == "600.00"
    assert lt["NVDA"]["weight_pct"] == "30.00"
    assert lt["NVDA"]["sources"] == [{"etf": "All-World ETF", "value": "100.00"}]

    # ASML direct vs ASML.AS in ETF — verify region mapping
    regions = {x["key"]: x["value"] for x in res["by_region"]}
    assert regions["North America"] == "600.00"  # 500 NVDA + 100 ETF->NVDA
    assert regions["Europe"] == "250.00"  # 200 ASML + 50 ETF->ASML.AS
    assert regions["Global / Crypto"] == "300.00"
    assert regions["Global / ETF"] == "850.00"
    assert res["coverage"]["sector_pct"] == "100.00"
    assert res["coverage"]["etf_lookthrough_pct"] == "15.00"
