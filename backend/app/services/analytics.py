"""Database-backed portfolio analytics orchestrator."""

from __future__ import annotations

import uuid
from bisect import bisect_right
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import owner_filter
from app.engine.ledger_engine import (
    EPS,
    AssetRef,
    EngineResult,
    EngineTx,
    PricePoint,
    compute_portfolio_analytics,
)
from app.models.asset import Asset
from app.models.market import PriceHistory
from app.models.portfolio import BrokerAccount, Portfolio
from app.models.preferences import BenchmarkHistory
from app.models.snapshot import CashSnapshotRecord, PositionSnapshotRecord
from app.models.transaction import Transaction
from app.services.market_data import (
    BENCHMARK_DEFINITIONS,
    load_fx_lookup,
    sync_asset_metadata,
    sync_asset_prices,
    sync_benchmarks,
    sync_fx_rates,
)

COUNTRY_TO_REGION: dict[str, str] = {
    "United States": "North America",
    "Canada": "North America",
    "Spain": "Europe",
    "Netherlands": "Europe",
    "France": "Europe",
    "Germany": "Europe",
    "United Kingdom": "Europe",
    "Ireland": "Europe",
    "Switzerland": "Europe",
    "Denmark": "Europe",
    "Italy": "Europe",
    "Sweden": "Europe",
    "Belgium": "Europe",
    "Finland": "Europe",
    "Norway": "Europe",
    "Austria": "Europe",
    "Portugal": "Europe",
    "Luxembourg": "Europe",
    "Poland": "Europe",
    "Japan": "Asia-Pacific",
    "Australia": "Asia-Pacific",
    "Singapore": "Asia-Pacific",
    "Hong Kong": "Asia-Pacific",
    "South Korea": "Asia-Pacific",
    "Taiwan": "Asia-Pacific",
    "New Zealand": "Asia-Pacific",
    "Israel": "Asia-Pacific",
    "China": "Emerging Markets",
    "India": "Emerging Markets",
    "Brazil": "Emerging Markets",
    "Mexico": "Emerging Markets",
    "South Africa": "Emerging Markets",
    "Cayman Islands": "Emerging Markets",
    "Bermuda": "Emerging Markets",
    "Indonesia": "Emerging Markets",
    "Saudi Arabia": "Emerging Markets",
    "Global": "Global / Crypto",
}

SYMBOL_SUFFIX_COUNTRY: dict[str, str] = {
    ".TO": "Canada",
    ".V": "Canada",
    ".AS": "Netherlands",
    ".PA": "France",
    ".DE": "Germany",
    ".L": "United Kingdom",
    ".MC": "Spain",
    ".MI": "Italy",
    ".SW": "Switzerland",
    ".T": "Japan",
    ".HK": "Hong Kong",
    ".AX": "Australia",
    ".KS": "South Korea",
    ".TW": "Taiwan",
    ".ST": "Sweden",
    ".CO": "Denmark",
    ".OL": "Norway",
    ".HE": "Finland",
    ".BR": "Belgium",
}


def _infer_country_from_symbol(
    symbol: str | None,
    known_stock_countries: dict[str, str],
) -> str | None:
    if not symbol:
        return None
    sym = symbol.strip().upper()
    if not sym:
        return None
    if sym in known_stock_countries:
        return known_stock_countries[sym]
    base_sym = sym.split(".", 1)[0]
    if base_sym in known_stock_countries:
        return known_stock_countries[base_sym]
    for suffix, country in SYMBOL_SUFFIX_COUNTRY.items():
        if sym.endswith(suffix):
            return country
    if "." not in sym and sym.isalpha():
        return "United States"
    return None


def _canonical_holding_key(symbol: str | None, name: str | None) -> str:
    raw = (symbol or name or "").strip().upper()
    if raw.endswith(".US"):
        raw = raw[:-3]
    return raw


def _serialize_bucket(
    totals: dict[str, Decimal],
    denominator: Decimal,
    *,
    limit: int | None = None,
) -> list[dict[str, str]]:
    ordered = sorted(totals.items(), key=lambda kv: kv[1], reverse=True)
    if limit is not None:
        ordered = ordered[:limit]
    return [
        {
            "key": k,
            "value": _q2(v),
            "weight_pct": _q2(
                (v / denominator * Decimal("100")) if denominator > 0 else Decimal("0")
            ),
        }
        for k, v in ordered
        if v > Decimal("0")
    ]


def compute_deep_diversification(
    positions: list[Any],
    assets_by_id: dict[str, Asset],
    total_market_value: Decimal,
) -> dict[str, Any]:
    """Compute sector, country, region, and ETF look-through underlying exposure in pure Decimal."""
    by_sector: dict[str, Decimal] = defaultdict(lambda: Decimal("0"))
    by_country: dict[str, Decimal] = defaultdict(lambda: Decimal("0"))
    by_region: dict[str, Decimal] = defaultdict(lambda: Decimal("0"))

    # Lookup table of known ticker -> country from cached stock metadata
    known_stock_countries: dict[str, str] = {}
    for asset in assets_by_id.values():
        if asset.country and asset.country != "Global":
            if asset.ticker:
                known_stock_countries[asset.ticker.upper()] = asset.country
            if asset.market_symbol:
                known_stock_countries[asset.market_symbol.upper()] = asset.country

    sector_covered_mv = Decimal("0")
    country_covered_mv = Decimal("0")
    total_etf_mv = Decimal("0")
    etf_covered_mv = Decimal("0")
    enriched_assets = 0
    total_assets = 0

    holdings_agg: dict[str, dict[str, Any]] = {}

    def _ensure_holding(key: str, symbol: str, name: str) -> dict[str, Any]:
        entry = holdings_agg.get(key)
        if entry is None:
            entry = {
                "key": key,
                "symbol": symbol,
                "name": name,
                "direct_value": Decimal("0"),
                "etf_value": Decimal("0"),
                "sources": defaultdict(lambda: Decimal("0")),
            }
            holdings_agg[key] = entry
        elif len(entry["name"]) < 4 and len(name) >= 4:
            entry["name"] = name
        return entry

    for p in positions:
        mv: Decimal = p.market_value_base
        if mv <= Decimal("0"):
            continue
        total_assets += 1
        asset = assets_by_id.get(p.asset_id)
        if asset is None:
            by_sector["Unclassified"] += mv
            by_country["Unclassified"] += mv
            by_region["Unclassified"] += mv
            continue

        is_enriched = bool(
            asset.sector
            or asset.country
            or asset.sector_weights
            or asset.top_holdings
            or asset.asset_class == "CRYPTO"
        )
        if is_enriched:
            enriched_assets += 1

        # 1. Sector exposure (with ETF look-through weights)
        if asset.sector_weights:
            sum_w = Decimal("0")
            for sec_name, raw_w in asset.sector_weights.items():
                try:
                    w = Decimal(str(raw_w))
                except Exception:
                    continue
                if w <= Decimal("0"):
                    continue
                sum_w += w
                by_sector[str(sec_name)] += mv * w
            covered_w = min(Decimal("1"), sum_w)
            sector_covered_mv += mv * covered_w
            if covered_w < Decimal("1"):
                by_sector["Unclassified"] += mv * (Decimal("1") - covered_w)
        elif asset.sector:
            by_sector[asset.sector] += mv
            sector_covered_mv += mv
        elif asset.asset_class == "CRYPTO":
            by_sector["Crypto"] += mv
            sector_covered_mv += mv
        else:
            by_sector["Unclassified"] += mv

        # 2. Country & Region exposure
        if asset.asset_class == "CRYPTO":
            by_country["Global"] += mv
            by_region["Global / Crypto"] += mv
            country_covered_mv += mv
        elif asset.country:
            by_country[asset.country] += mv
            region = COUNTRY_TO_REGION.get(asset.country, "Other")
            by_region[region] += mv
            country_covered_mv += mv
        elif asset.top_holdings:
            covered_w = Decimal("0")
            for h in asset.top_holdings:
                if not isinstance(h, dict):
                    continue
                try:
                    w = Decimal(str(h.get("weight", 0)))
                except Exception:
                    continue
                if w <= Decimal("0"):
                    continue
                inferred = _infer_country_from_symbol(h.get("symbol"), known_stock_countries)
                if inferred:
                    by_country[inferred] += mv * w
                    by_region[COUNTRY_TO_REGION.get(inferred, "Other")] += mv * w
                    country_covered_mv += mv * w
                    covered_w += w
            covered_w = min(Decimal("1"), covered_w)
            remainder = mv * (Decimal("1") - covered_w)
            if remainder > Decimal("0"):
                by_country["Global / ETF"] += remainder
                by_region["Global / ETF"] += remainder
        else:
            by_country["Unclassified"] += mv
            by_region["Unclassified"] += mv

        # 3. Look-through underlying holdings (direct + via ETFs)
        if asset.asset_class == "ETF":
            total_etf_mv += mv
            if asset.top_holdings:
                etf_sum_w = Decimal("0")
                for h in asset.top_holdings:
                    if not isinstance(h, dict):
                        continue
                    try:
                        w = Decimal(str(h.get("weight", 0)))
                    except Exception:
                        continue
                    if w <= Decimal("0"):
                        continue
                    etf_sum_w += w
                    h_sym = str(h.get("symbol") or "").strip()
                    h_name = str(h.get("name") or h_sym).strip()
                    key = _canonical_holding_key(h_sym, h_name)
                    if not key:
                        continue
                    entry = _ensure_holding(key, h_sym or key, h_name or key)
                    contrib = mv * w
                    entry["etf_value"] += contrib
                    entry["sources"][asset.name] += contrib
                etf_covered_mv += mv * min(Decimal("1"), etf_sum_w)
        else:
            d_sym = asset.ticker or asset.market_symbol or asset.isin or asset.name
            key = _canonical_holding_key(asset.ticker or asset.market_symbol, asset.name)
            if key:
                entry = _ensure_holding(key, d_sym, asset.name)
                entry["direct_value"] += mv

    # Serialize top 15 underlying exposures sorted by total value
    lookthrough_rows: list[dict[str, Any]] = []
    for entry in holdings_agg.values():
        total_val: Decimal = entry["direct_value"] + entry["etf_value"]
        if total_val <= Decimal("0"):
            continue
        weight = (
            (total_val / total_market_value * Decimal("100"))
            if total_market_value > 0
            else Decimal("0")
        )
        sources_list = [
            {"etf": etf_name, "value": _q2(val)}
            for etf_name, val in sorted(
                entry["sources"].items(), key=lambda kv: kv[1], reverse=True
            )
            if val > Decimal("0")
        ]
        lookthrough_rows.append(
            {
                "key": entry["key"],
                "symbol": entry["symbol"],
                "name": entry["name"],
                "direct_value": _q2(entry["direct_value"]),
                "etf_value": _q2(entry["etf_value"]),
                "total_value": _q2(total_val),
                "weight_pct": _q2(weight),
                "sources": sources_list,
                "_sort": total_val,
            }
        )
    lookthrough_rows.sort(key=lambda r: r["_sort"], reverse=True)
    for r in lookthrough_rows:
        r.pop("_sort", None)

    sector_pct = (
        (sector_covered_mv / total_market_value * Decimal("100"))
        if total_market_value > 0
        else Decimal("0")
    )
    country_pct = (
        (country_covered_mv / total_market_value * Decimal("100"))
        if total_market_value > 0
        else Decimal("0")
    )
    etf_lt_pct = (
        (etf_covered_mv / total_etf_mv * Decimal("100")) if total_etf_mv > 0 else Decimal("100")
    )

    return {
        "by_sector": _serialize_bucket(by_sector, total_market_value),
        "by_country": _serialize_bucket(by_country, total_market_value, limit=15),
        "by_region": _serialize_bucket(by_region, total_market_value),
        "lookthrough_holdings": lookthrough_rows[:15],
        "coverage": {
            "sector_pct": _q2(min(Decimal("100"), sector_pct)),
            "country_pct": _q2(min(Decimal("100"), country_pct)),
            "etf_lookthrough_pct": _q2(min(Decimal("100"), etf_lt_pct)),
            "enriched_assets": enriched_assets,
            "total_assets": total_assets,
        },
    }


def _q2(val: Decimal) -> str:
    return str(val.quantize(Decimal("0.01")))


def _q8(val: Decimal) -> str:
    return str(val.normalize()) if val != 0 else "0"


async def run_portfolio_engine(
    db: AsyncSession,
    *,
    base_currency: str = "EUR",
    include_banking: bool = False,
    owner_id: uuid.UUID | None = None,
) -> tuple[EngineResult, list[PositionSnapshotRecord], list[CashSnapshotRecord]]:
    """Load ledger rows, cached prices, and FX rates, then run the Decimal engine."""
    asset_rows = (await db.execute(select(Asset))).scalars().all()
    assets_map: dict[str, AssetRef] = {
        str(a.id): AssetRef(
            id=str(a.id),
            isin=a.isin,
            ticker=a.ticker,
            name=a.name,
            asset_class=a.asset_class,
            currency=a.currency,
        )
        for a in asset_rows
    }

    tx_rows = (
        await db.execute(
            select(Transaction, BrokerAccount.broker)
            .join(BrokerAccount, BrokerAccount.id == Transaction.broker_account_id)
            .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
            .where(owner_filter(Portfolio.owner_id, owner_id))
            .order_by(Transaction.executed_at.asc())
        )
    ).all()

    engine_txs = [
        EngineTx(
            id=str(tx.id),
            broker=broker,
            executed_at=tx.executed_at,
            tx_type=tx.tx_type,
            asset_id=str(tx.asset_id) if tx.asset_id else None,
            asset_class=tx.asset_class,
            quantity=tx.quantity,
            unit_price=tx.unit_price,
            price_currency=tx.price_currency,
            gross_amount=tx.gross_amount,
            fee=tx.fee,
            tax_withheld=tx.tax_withheld,
            currency=tx.currency,
            original_amount=tx.original_amount,
            original_currency=tx.original_currency,
            fx_rate=tx.fx_rate,
            is_banking_activity=tx.is_banking_activity,
            raw_metadata=tx.raw_metadata or {},
        )
        for tx, broker in tx_rows
    ]

    # Load latest market price per asset
    price_rows = (
        await db.execute(
            select(PriceHistory).order_by(PriceHistory.asset_id, PriceHistory.price_date.desc())
        )
    ).scalars().all()
    latest_prices: dict[str, PricePoint] = {}
    for pr in price_rows:
        aid = str(pr.asset_id)
        if aid not in latest_prices:
            latest_prices[aid] = PricePoint(
                price=pr.close_price,
                currency=pr.currency,
                as_of=pr.price_date,
                source="market",
            )

    # Load latest broker snapshots as secondary valuation fallback & reconciliation target
    pos_snaps = (
        await db.execute(
            select(PositionSnapshotRecord)
            .join(BrokerAccount, BrokerAccount.id == PositionSnapshotRecord.broker_account_id)
            .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
            .where(owner_filter(Portfolio.owner_id, owner_id))
            .order_by(PositionSnapshotRecord.as_of.desc())
        )
    ).scalars().all()
    cash_snaps = (
        await db.execute(
            select(CashSnapshotRecord)
            .join(BrokerAccount, BrokerAccount.id == CashSnapshotRecord.broker_account_id)
            .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
            .where(owner_filter(Portfolio.owner_id, owner_id))
            .order_by(CashSnapshotRecord.as_of.desc())
        )
    ).scalars().all()

    snap_prices: dict[str, PricePoint] = {}
    for s in pos_snaps:
        if s.asset_id and s.close_price is not None and s.close_price > 0:
            aid = str(s.asset_id)
            if aid not in snap_prices:
                snap_prices[aid] = PricePoint(
                    price=s.close_price,
                    currency=s.currency,
                    as_of=s.as_of.date(),
                    source="broker_snapshot",
                )

    fx_table = await load_fx_lookup(db)
    fx_dates_cache: dict[tuple[str, str], list[date]] = {
        pair: [d for d, _ in series] for pair, series in fx_table.items()
    }

    missing_fx_pairs: set[str] = set()

    def fx_lookup(from_ccy: str, to_ccy: str, on_date: date) -> Decimal:
        f, t = from_ccy.upper(), to_ccy.upper()
        if f == t:
            return Decimal("1")
        series = fx_table.get((f, t))
        if series:
            dates = fx_dates_cache[(f, t)]
            idx = bisect_right(dates, on_date) - 1
            if idx >= 0:
                return series[idx][1]
            return series[0][1]
        # Triangulate through EUR if direct pair is absent
        if f != "EUR" and t != "EUR":
            r1 = fx_lookup(f, "EUR", on_date)
            r2 = fx_lookup("EUR", t, on_date)
            if (f, "EUR") in fx_table and ("EUR", t) in fx_table:
                return r1 * r2
        missing_fx_pairs.add(f"{f}/{t}")
        return Decimal("1")

    def price_lookup(asset: AssetRef) -> PricePoint | None:
        return latest_prices.get(asset.id) or snap_prices.get(asset.id)

    result = compute_portfolio_analytics(
        engine_txs,
        assets_map,
        base_currency=base_currency,
        fx_lookup=fx_lookup,
        price_lookup=price_lookup,
        include_banking=include_banking,
        as_of=datetime.now(UTC).date(),
        missing_fx_pairs=missing_fx_pairs,
    )
    return result, list(pos_snaps), list(cash_snaps)


async def compute_daily_changes(
    db: AsyncSession,
    res: EngineResult,
    base_currency: str = "EUR",
) -> tuple[dict[str, tuple[Decimal, Decimal]], Decimal, Decimal]:
    """Return ({asset_id: (daily_change_base, daily_pct)}, total_daily_base, total_daily_pct)."""
    if not res.positions:
        return {}, Decimal("0"), Decimal("0")

    asset_ids = [p.asset_id for p in res.positions]
    price_rows = (
        await db.execute(
            select(PriceHistory)
            .where(PriceHistory.asset_id.in_(asset_ids))
            .order_by(PriceHistory.asset_id, PriceHistory.price_date.desc())
        )
    ).scalars().all()

    last_two: dict[str, list[PriceHistory]] = defaultdict(list)
    for pr in price_rows:
        aid = str(pr.asset_id)
        if len(last_two[aid]) < 2:
            last_two[aid].append(pr)

    changes: dict[str, tuple[Decimal, Decimal]] = {}
    total_daily = Decimal("0")
    total_prev = Decimal("0")

    for p in res.positions:
        pair = last_two.get(p.asset_id, [])
        if len(pair) == 2 and pair[1].close_price > 0:
            latest_px, prev_px = pair[0].close_price, pair[1].close_price
            daily_px_diff = latest_px - prev_px
            daily_base = daily_px_diff * p.quantity * p.fx_to_base
            daily_pct = (daily_px_diff / prev_px) * Decimal("100")
            prev_mv = prev_px * p.quantity * p.fx_to_base
            changes[p.asset_id] = (daily_base, daily_pct)
            total_daily += daily_base
            total_prev += prev_mv
        else:
            changes[p.asset_id] = (Decimal("0"), Decimal("0"))
            total_prev += p.market_value_base

    total_pct = (total_daily / total_prev * Decimal("100")) if total_prev > 0 else Decimal("0")
    return changes, total_daily, total_pct


async def _compute_cash_ledger(
    db: AsyncSession,
    base_currency: str,
    fx_at: Any,
    sample_dates: list[date],
    owner_id: uuid.UUID | None = None,
) -> tuple[dict[date, dict[str, Decimal]], dict[str, str]]:
    """Reconstruct daily cash balance per broker in base_currency across sample_dates.

    Anchors Revolut bank cash to its official closing cash_snapshot when available
    (since Revolut consolidated statements omit crypto funding debits from the bank table).
    """
    tx_rows = (
        await db.execute(
            select(Transaction, BrokerAccount.broker)
            .join(BrokerAccount, BrokerAccount.id == Transaction.broker_account_id)
            .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
            .where(owner_filter(Portfolio.owner_id, owner_id))
            .order_by(Transaction.executed_at.asc())
        )
    ).all()

    snap_rows = (
        await db.execute(
            select(CashSnapshotRecord, BrokerAccount.broker)
            .join(BrokerAccount, BrokerAccount.id == CashSnapshotRecord.broker_account_id)
            .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
            .where(owner_filter(Portfolio.owner_id, owner_id))
            .order_by(CashSnapshotRecord.as_of.desc())
        )
    ).all()

    # Latest official snapshot per (broker, currency)
    latest_snaps: dict[tuple[str, str], Decimal] = {}
    for s, brk in snap_rows:
        key = (brk, s.currency.upper())
        if key not in latest_snaps:
            latest_snaps[key] = s.amount

    sources: dict[str, str] = {}
    for brk in {b for _, b in tx_rows}:
        if brk == "interactive_brokers":
            sources[brk] = "snapshot" if any(k[0] == brk for k in latest_snaps) else "ledger"
        elif brk == "revolut":
            sources[brk] = "snapshot" if ("revolut", "EUR") in latest_snaps else "ledger"
        elif brk == "revolut_x":
            sources[brk] = "excluded_sweep"
        else:
            sources[brk] = "ledger"

    # Running balance in original currencies per broker
    running: dict[tuple[str, str], Decimal] = defaultdict(Decimal)
    n_tx = len(tx_rows)
    tx_idx = 0

    def _apply_cash_tx(tx: Transaction, b: str) -> None:
        ccy = tx.currency.upper()
        t = tx.tx_type
        g = abs(tx.gross_amount)
        f = abs(tx.fee)
        tax = abs(tx.tax_withheld)

        if b == "trade_republic":
            if t in ("DEPOSIT", "INTEREST", "DIVIDEND"):
                running[(b, ccy)] += g - tax
            elif t in ("WITHDRAWAL", "FEE", "TAX"):
                running[(b, ccy)] -= g
            elif t == "BUY":
                running[(b, ccy)] -= g + f
            elif t == "SELL":
                running[(b, ccy)] += g - f - tax
        elif b == "trading212":
            # Trading 212 Gross Total already includes currency conversion fee on trades
            if t == "DEPOSIT":
                running[(b, ccy)] += g
            elif t == "WITHDRAWAL":
                running[(b, ccy)] -= g
            elif t in ("INTEREST", "DIVIDEND"):
                running[(b, ccy)] += g - tax
            elif t == "BUY":
                running[(b, ccy)] -= g
            elif t == "SELL":
                running[(b, ccy)] += g
        elif b == "interactive_brokers":
            if t == "DEPOSIT":
                running[(b, ccy)] += g
            elif t == "WITHDRAWAL":
                running[(b, ccy)] -= g
            elif t == "BUY":
                running[(b, ccy)] -= g + f
            elif t == "SELL":
                running[(b, ccy)] += g - f
            elif t == "FX_CONVERSION":
                if tx.quantity < 0:
                    running[(b, "EUR")] += tx.quantity
                    running[(b, "CAD")] += g
                else:
                    running[(b, "EUR")] += tx.quantity
                    running[(b, "CAD")] -= g
        elif b == "revolut":
            sec = (tx.raw_metadata or {}).get("source_section")
            if sec == "bank_current_account":
                if t == "DEPOSIT":
                    running[(b, ccy)] += g
                elif t == "WITHDRAWAL":
                    running[(b, ccy)] -= g

    # First calculate Revolut bank end delta so we can anchor Revolut EUR cleanly to snapshot
    raw_by_date: dict[date, dict[str, Decimal]] = {}
    for s_date in sample_dates:
        while tx_idx < n_tx and tx_rows[tx_idx][0].executed_at.astimezone(UTC).date() <= s_date:
            _apply_cash_tx(tx_rows[tx_idx][0], tx_rows[tx_idx][1])
            tx_idx += 1

        day_map: dict[str, Decimal] = defaultdict(Decimal)
        for (brk, ccy), amt in running.items():
            if brk == "revolut_x":
                continue
            val_base = amt * fx_at(ccy, s_date)
            day_map[brk] += val_base
        raw_by_date[s_date] = {b: max(Decimal("0"), v) for b, v in day_map.items()}

    # Anchor Revolut EUR history to official closing snapshot (no phantom crypto-funding cash)
    if ("revolut", "EUR") in latest_snaps and sample_dates:
        snap_eur = max(Decimal("0"), latest_snaps[("revolut", "EUR")])
        last_dt = sample_dates[-1]
        raw_last = raw_by_date[last_dt].get("revolut", Decimal("0"))
        if raw_last > 0:
            scale = snap_eur / raw_last
            for d in sample_dates:
                if "revolut" in raw_by_date[d]:
                    raw_by_date[d]["revolut"] = (raw_by_date[d]["revolut"] * scale).quantize(
                        Decimal("0.01")
                    )
        raw_by_date[last_dt]["revolut"] = snap_eur

    # Ensure IBKR final point equals official snapshot sum cleanly
    if any(k[0] == "interactive_brokers" for k in latest_snaps) and sample_dates:
        last_dt = sample_dates[-1]
        ib_snap = sum(
            (
                amt * fx_at(ccy, last_dt)
                for (b, ccy), amt in latest_snaps.items()
                if b == "interactive_brokers"
            ),
            Decimal("0"),
        )
        raw_by_date[last_dt]["interactive_brokers"] = max(Decimal("0"), ib_snap)

    return raw_by_date, sources


def serialize_overview(
    res: EngineResult,
    daily_change_base: Decimal = Decimal("0"),
    daily_change_pct: Decimal = Decimal("0"),
    cash_by_broker: dict[str, Decimal] | None = None,
    cash_sources: dict[str, str] | None = None,
    money_invested_net: Decimal = Decimal("0"),
) -> dict[str, Any]:
    cash_map = cash_by_broker or {}
    total_cash = sum(cash_map.values(), Decimal("0"))
    total_wealth = res.total_market_value + total_cash
    has_investments = res.total_market_value > 0 or len(res.positions) > 0
    invest_diff = res.total_market_value - money_invested_net
    invest_diff_pct = (
        (invest_diff / money_invested_net * Decimal("100"))
        if money_invested_net > 0
        else Decimal("0")
    )
    return {
        "base_currency": res.base_currency,
        "as_of": res.as_of.isoformat(),
        "total_market_value": _q2(res.total_market_value),
        "total_cash": _q2(total_cash),
        "total_wealth": _q2(total_wealth),
        "cash_by_broker": {k: _q2(v) for k, v in sorted(cash_map.items())},
        "cash_sources": cash_sources or {},
        "money_invested_net": _q2(money_invested_net),
        "invest_diff_base": _q2(invest_diff),
        "invest_diff_pct": _q2(invest_diff_pct),
        "has_investments": has_investments,
        "total_cost_basis_fifo": _q2(res.total_cost_basis_fifo),
        "total_cost_basis_avg": _q2(res.total_cost_basis_avg),
        "total_unrealized_pnl_fifo": _q2(res.total_unrealized_pnl_fifo),
        "total_unrealized_pnl_avg": _q2(res.total_unrealized_pnl_avg),
        "total_unrealized_pct": _q2(res.total_unrealized_pct),
        "daily_change_base": _q2(daily_change_base),
        "daily_change_pct": _q2(daily_change_pct),
        "total_realized_pnl": _q2(res.total_realized_pnl),
        "total_asset_return": _q2(res.total_asset_return),
        "total_fx_impact": _q2(res.total_fx_impact),
        "total_dividends": _q2(res.total_dividends),
        "total_dividends_net": _q2(res.total_dividends_net),
        "total_interest": _q2(res.total_interest),
        "total_fees": _q2(res.total_fees),
        "total_taxes": _q2(res.total_taxes),
        "total_deposits": _q2(res.total_deposits),
        "total_withdrawals": _q2(res.total_withdrawals),
        "net_deposits": _q2(res.net_deposits),
        "xirr_pct": _q2(res.xirr_pct) if res.xirr_pct is not None else None,
        "open_positions_count": len(res.positions),
        "closed_positions_count": len(res.closed_positions_pnl),
        "realized_sales_count": len(res.realized_sales),
        "unmatched_sells_count": len(res.unmatched_sells),
        "missing_fx_pairs": res.missing_fx_pairs,
        "data_warnings": res.data_warnings,
    }


def serialize_positions(
    res: EngineResult,
    method: str = "fifo",
    daily_changes: dict[str, tuple[Decimal, Decimal]] | None = None,
) -> list[dict[str, Any]]:
    use_avg = method.lower() == "avg"
    out = []
    for p in res.positions:
        cost_basis = p.cost_basis_avg_base if use_avg else p.cost_basis_fifo_base
        avg_cost = p.avg_cost_avg_base if use_avg else p.avg_cost_fifo_base
        unreal = p.unrealized_pnl_avg_base if use_avg else p.unrealized_pnl_fifo_base
        d_base, d_pct = (
            daily_changes.get(p.asset_id, (Decimal("0"), Decimal("0")))
            if daily_changes
            else (Decimal("0"), Decimal("0"))
        )
        out.append(
            {
                "asset_id": p.asset_id,
                "isin": p.isin,
                "ticker": p.ticker,
                "name": p.name,
                "asset_class": p.asset_class,
                "native_currency": p.native_currency,
                "quantity": _q8(p.quantity),
                "brokers": {k: _q8(v) for k, v in p.brokers.items()},
                "cost_basis_base": _q2(cost_basis),
                "avg_cost_base": _q2(avg_cost),
                "current_price_native": _q8(p.current_price_native),
                "price_currency": p.price_currency,
                "price_source": p.price_source,
                "price_as_of": p.price_as_of.isoformat() if p.price_as_of else None,
                "fx_to_base": _q8(p.fx_to_base),
                "market_value_base": _q2(p.market_value_base),
                "unrealized_pnl_base": _q2(unreal),
                "unrealized_pnl_pct": _q2(p.unrealized_pnl_pct),
                "daily_change_base": _q2(d_base),
                "daily_change_pct": _q2(d_pct),
                "asset_return_base": _q2(p.asset_return_base),
                "fx_impact_base": _q2(p.fx_impact_base),
                "realized_pnl_base": _q2(p.realized_pnl_base),
                "dividends_base": _q2(p.dividends_base),
                "fees_base": _q2(p.fees_base),
                "weight_pct": _q2(p.weight_pct),
                "fx_missing": p.fx_missing,
                "open_lots_count": len(p.open_lots),
            }
        )
    return out


async def build_reconciliation(
    db: AsyncSession,
    res: EngineResult,
    pos_snaps: list[PositionSnapshotRecord],
    owner_id: uuid.UUID | None = None,
) -> list[dict[str, Any]]:
    """Compare engine-computed live quantities against latest broker snapshots."""
    accounts = {
        str(a.id): a.broker
        for a in (
            await db.execute(
                select(BrokerAccount)
                .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
                .where(owner_filter(Portfolio.owner_id, owner_id))
            )
        ).scalars().all()
    }
    seen: set[tuple[str, str]] = set()
    rows: list[dict[str, Any]] = []

    for snap in pos_snaps:
        broker = accounts.get(str(snap.broker_account_id), "unknown")
        key = (broker, str(snap.asset_id or snap.ticker))
        if key in seen:
            continue
        seen.add(key)

        aid = str(snap.asset_id) if snap.asset_id else ""
        # Consolidated Revolut crypto snapshot aggregates BTC across Revolut + Revolut X
        if broker == "revolut" and snap.asset_class == "CRYPTO":
            computed = res.computed_holdings_by_asset.get(aid, Decimal("0"))
            scope = "consolidated_crypto"
        else:
            computed = res.computed_holdings_by_broker_asset.get((broker, aid), Decimal("0"))
            scope = broker

        diff = computed - snap.quantity
        rows.append(
            {
                "scope": scope,
                "ticker": snap.ticker,
                "isin": snap.isin,
                "as_of": snap.as_of.date().isoformat(),
                "broker_qty": _q8(snap.quantity),
                "computed_qty": _q8(computed),
                "diff": _q8(diff),
                "matched": abs(diff) <= max(EPS, snap.quantity * Decimal("0.005")),
                "currency": snap.currency,
            }
        )
    return rows


async def build_portfolio_history(
    db: AsyncSession,
    *,
    period: str = "1Y",
    base_currency: str = "EUR",
    benchmark: str | None = None,
    owner_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    """Build daily total & per-broker portfolio value series plus TWR % vs benchmark."""
    assets = {str(a.id): a for a in (await db.execute(select(Asset))).scalars().all()}
    tx_rows = (
        await db.execute(
            select(Transaction, BrokerAccount.broker)
            .join(BrokerAccount, BrokerAccount.id == Transaction.broker_account_id)
            .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
            .where(owner_filter(Portfolio.owner_id, owner_id))
            .order_by(Transaction.executed_at.asc())
        )
    ).all()

    trade_txs = [
        (tx, broker)
        for tx, broker in tx_rows
        if tx.asset_id
        and tx.tx_type in ("BUY", "SELL", "SPLIT", "CORPORATE_ACTION", "STAKING_REWARD")
        and tx.asset_class != "CASH"
    ]
    if not trade_txs:
        return {
            "base_currency": base_currency.upper(),
            "period": period,
            "brokers": [],
            "benchmarks_available": [
                {"symbol": s, "name": n} for s, n in BENCHMARK_DEFINITIONS
            ],
            "benchmark": benchmark,
            "series": [],
        }

    today = datetime.now(UTC).date()
    first_tx_date = trade_txs[0][0].executed_at.astimezone(UTC).date()
    if period == "1M":
        start_date = max(first_tx_date, today - timedelta(days=30))
    elif period == "3M":
        start_date = max(first_tx_date, today - timedelta(days=90))
    elif period == "YTD":
        start_date = max(first_tx_date, date(today.year, 1, 1))
    elif period == "1Y":
        start_date = max(first_tx_date, today - timedelta(days=365))
    else:
        start_date = first_tx_date

    # Sample weekly for very long ranges (>400 days) to keep payloads crisp & fast
    span_days = (today - start_date).days
    step = 7 if span_days > 400 else (2 if span_days > 180 else 1)

    sample_dates: list[date] = []
    cur = start_date
    while cur < today:
        sample_dates.append(cur)
        cur += timedelta(days=step)
    sample_dates.append(today)

    # Load cached prices & FX rates once
    price_rows = (
        await db.execute(
            select(
                PriceHistory.asset_id,
                PriceHistory.price_date,
                PriceHistory.close_price,
                PriceHistory.currency,
            ).order_by(PriceHistory.price_date.asc())
        )
    ).all()
    prices_by_asset: dict[str, tuple[list[date], list[Decimal], str]] = {}
    tmp_p: dict[str, list[tuple[date, Decimal, str]]] = defaultdict(list)
    for aid, pdt, px, ccy in price_rows:
        tmp_p[str(aid)].append((pdt, px, ccy))
    for aid, items in tmp_p.items():
        prices_by_asset[aid] = ([i[0] for i in items], [i[1] for i in items], items[-1][2])

    fx_table = await load_fx_lookup(db)
    fx_dates = {pair: [d for d, _ in s] for pair, s in fx_table.items()}
    base_ccy = base_currency.upper()

    def fx_at(from_ccy: str, on_dt: date) -> Decimal:
        f = from_ccy.upper()
        if f == base_ccy:
            return Decimal("1")
        series = fx_table.get((f, base_ccy))
        if not series:
            return Decimal("1")
        idx = bisect_right(fx_dates[(f, base_ccy)], on_dt) - 1
        return series[idx][1] if idx >= 0 else series[0][1]

    def price_at(
        aid: str, on_dt: date, fallback_px: Decimal, fallback_ccy: str
    ) -> tuple[Decimal, str]:
        entry = prices_by_asset.get(aid)
        if not entry:
            return fallback_px, fallback_ccy
        dates, vals, ccy = entry
        idx = bisect_right(dates, on_dt) - 1
        if idx >= 0:
            return vals[idx], ccy
        return fallback_px, fallback_ccy

    # Load benchmark series if requested
    bench_dates: list[date] = []
    bench_vals: list[Decimal] = []
    if benchmark:
        b_rows = (
            await db.execute(
                select(BenchmarkHistory.price_date, BenchmarkHistory.close_price)
                .where(BenchmarkHistory.symbol == benchmark)
                .order_by(BenchmarkHistory.price_date.asc())
            )
        ).all()
        bench_dates = [r[0] for r in b_rows]
        bench_vals = [r[1] for r in b_rows]

    def bench_at(on_dt: date) -> Decimal | None:
        if not bench_dates:
            return None
        idx = bisect_right(bench_dates, on_dt) - 1
        return bench_vals[idx] if idx >= 0 else bench_vals[0]

    # Pre-group splits by broker:date
    split_groups: dict[str, list[tuple[Transaction, str]]] = defaultdict(list)
    for tx, brk in trade_txs:
        if tx.tx_type == "SPLIT":
            split_groups[f"{brk}:{tx.executed_at.astimezone(UTC).date().isoformat()}"].append(
                (tx, brk)
            )
    handled_splits: set[str] = set()

    # Reconstruct daily cash balances across all brokers for total wealth & "no invest" line
    cash_by_date, cash_sources = await _compute_cash_ledger(
        db, base_ccy, fx_at, sample_dates, owner_id=owner_id
    )
    all_brokers = sorted({b for _, b in trade_txs} | set(cash_sources.keys()))

    # Walk transactions in chronological order emitting snapshots on each sample date
    qty_by_broker_asset: dict[str, dict[str, Decimal]] = defaultdict(lambda: defaultdict(Decimal))
    last_tx_px: dict[str, tuple[Decimal, str]] = {}
    cumulative_net_deployed = Decimal("0")
    deployed_by_broker: dict[str, Decimal] = defaultdict(Decimal)

    tx_idx = 0
    n_tx = len(trade_txs)
    prev_invested: Decimal | None = None
    twr_growth = Decimal("1")
    bench_base: Decimal | None = None
    series_out: list[dict[str, Any]] = []

    for s_date in sample_dates:
        day_flow = Decimal("0")
        while tx_idx < n_tx and trade_txs[tx_idx][0].executed_at.astimezone(UTC).date() <= s_date:
            tx, brk = trade_txs[tx_idx]
            tx_idx += 1
            aid = str(tx.asset_id)
            t_dt = tx.executed_at.astimezone(UTC).date()
            in_window = prev_invested is not None

            if tx.unit_price is not None and tx.unit_price > 0:
                last_tx_px[aid] = (tx.unit_price, tx.price_currency or tx.currency)

            if tx.tx_type in ("BUY", "STAKING_REWARD", "CORPORATE_ACTION"):
                qty_by_broker_asset[brk][aid] += abs(tx.quantity)
                if tx.tx_type == "BUY":
                    cost_b = (abs(tx.gross_amount) + abs(tx.fee)) * fx_at(tx.currency, t_dt)
                    cumulative_net_deployed += cost_b
                    deployed_by_broker[brk] += cost_b
                    if in_window:
                        day_flow += cost_b
            elif tx.tx_type == "SELL":
                qty_by_broker_asset[brk][aid] = max(
                    Decimal("0"), qty_by_broker_asset[brk][aid] - abs(tx.quantity)
                )
                proceeds_b = (abs(tx.gross_amount) - abs(tx.fee)) * fx_at(tx.currency, t_dt)
                cumulative_net_deployed -= proceeds_b
                deployed_by_broker[brk] -= proceeds_b
                if in_window:
                    day_flow -= proceeds_b
            elif tx.tx_type == "SPLIT":
                tid = str(tx.id)
                if tid in handled_splits:
                    continue
                gkey = f"{brk}:{t_dt.isoformat()}"
                grp = split_groups[gkey]
                for g_tx, _ in grp:
                    handled_splits.add(str(g_tx.id))
                closes = [g_tx for g_tx, _ in grp if g_tx.quantity < 0 and g_tx.asset_id]
                opens = [g_tx for g_tx, _ in grp if g_tx.quantity > 0 and g_tx.asset_id]
                if closes and opens:
                    old_id, new_id = str(closes[0].asset_id), str(opens[0].asset_id)
                    o_sum = sum((abs(c.quantity) for c in closes), Decimal("0"))
                    n_sum = sum((abs(o.quantity) for o in opens), Decimal("0"))
                    if o_sum > 0 and n_sum > 0:
                        ratio = n_sum / o_sum
                        if old_id == new_id:
                            qty_by_broker_asset[brk][old_id] *= ratio
                        else:
                            qty_by_broker_asset[brk][new_id] += (
                                qty_by_broker_asset[brk][old_id] * ratio
                            )
                            qty_by_broker_asset[brk][old_id] = Decimal("0")

        invested_by_broker: dict[str, Decimal] = {}
        total_by_broker: dict[str, Decimal] = {}
        day_cash_map = cash_by_date.get(s_date, {})
        invested_val = Decimal("0")
        cash_val = Decimal("0")
        for brk in all_brokers:
            b_inv = Decimal("0")
            for aid, qty in qty_by_broker_asset[brk].items():
                if qty <= EPS:
                    continue
                a_obj = assets.get(aid)
                fb_px, fb_ccy = last_tx_px.get(
                    aid, (Decimal("0"), a_obj.currency if a_obj else base_ccy)
                )
                px, px_ccy = price_at(aid, s_date, fb_px, fb_ccy)
                # Guard against retroactively split-adjusted Yahoo prices applied to pre-split lots
                if fb_px > 0 and px_ccy == fb_ccy:
                    ratio_chk = px / fb_px
                    if ratio_chk > Decimal("3.5") or ratio_chk < Decimal("0.28"):
                        px = fb_px
                b_inv += qty * px * fx_at(px_ccy, s_date)
            b_cash = day_cash_map.get(brk, Decimal("0"))
            invested_by_broker[brk] = b_inv
            total_by_broker[brk] = b_inv + b_cash
            invested_val += b_inv
            cash_val += b_cash

        total_wealth = invested_val + cash_val
        has_inv = invested_val > EPS or cumulative_net_deployed > EPS
        # Wealth had user never started investing (same cash + deployed capital without market P&L)
        no_invest_total = cash_val + cumulative_net_deployed if has_inv else None

        # Chain-link TWR sub-period return on invested portfolio (stripping out net buy/sell flows)
        if prev_invested is not None and prev_invested > Decimal("1"):
            r_sub = (invested_val - day_flow - prev_invested) / prev_invested
            if Decimal("-0.5") < r_sub < Decimal("1.0"):
                twr_growth *= Decimal("1") + r_sub
        prev_invested = invested_val
        twr_pct = (twr_growth - Decimal("1")) * Decimal("100")

        point: dict[str, Any] = {
            "date": s_date.isoformat(),
            "total": _q2(total_wealth),
            "invested": _q2(invested_val),
            "cash": _q2(cash_val),
            "net_deployed": _q2(cumulative_net_deployed),
            "no_invest_total": _q2(no_invest_total) if no_invest_total is not None else None,
            "twr_pct": _q2(twr_pct),
            "by_broker": {brk: _q2(v) for brk, v in total_by_broker.items()},
            "invested_by_broker": {brk: _q2(v) for brk, v in invested_by_broker.items()},
            "deployed_by_broker": {
                brk: _q2(deployed_by_broker.get(brk, Decimal("0"))) for brk in all_brokers
            },
        }
        if benchmark:
            b_px = bench_at(s_date)
            if b_px is not None and b_px > 0:
                if bench_base is None:
                    bench_base = b_px
                point["benchmark_pct"] = _q2((b_px / bench_base - Decimal("1")) * Decimal("100"))
        series_out.append(point)

    return {
        "base_currency": base_ccy,
        "period": period,
        "brokers": all_brokers,
        "cash_sources": cash_sources,
        "has_investments": bool(series_out and Decimal(series_out[-1]["invested"]) > EPS),
        "benchmark": benchmark,
        "benchmarks_available": [
            {"symbol": s, "name": n} for s, n in BENCHMARK_DEFINITIONS
        ],
        "series": series_out,
    }


async def build_position_detail(
    db: AsyncSession,
    asset_id: str,
    *,
    base_currency: str = "EUR",
    owner_id: uuid.UUID | None = None,
) -> dict[str, Any] | None:
    """Return full detail for one asset: price chart, open FIFO lots, brokers, and tx history."""
    res, _, _ = await run_portfolio_engine(db, base_currency=base_currency, owner_id=owner_id)
    pos = next((p for p in res.positions if p.asset_id == asset_id), None)
    asset = (await db.execute(select(Asset).where(Asset.id == asset_id))).scalar_one_or_none()
    if asset is None:
        return None

    daily_changes, _, _ = await compute_daily_changes(db, res, base_currency)
    d_base, d_pct = daily_changes.get(asset_id, (Decimal("0"), Decimal("0")))

    price_rows = (
        await db.execute(
            select(PriceHistory)
            .where(PriceHistory.asset_id == asset.id)
            .order_by(PriceHistory.price_date.asc())
        )
    ).scalars().all()

    tx_rows = (
        await db.execute(
            select(Transaction, BrokerAccount.broker)
            .join(BrokerAccount, BrokerAccount.id == Transaction.broker_account_id)
            .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
            .where(owner_filter(Portfolio.owner_id, owner_id), Transaction.asset_id == asset.id)
            .order_by(Transaction.executed_at.desc())
        )
    ).all()
    if pos is None and not tx_rows:
        return None

    return {
        "asset_id": asset_id,
        "isin": asset.isin,
        "ticker": asset.ticker,
        "name": asset.name,
        "asset_class": asset.asset_class,
        "currency": asset.currency,
        "exchange": asset.exchange,
        "market_symbol": asset.market_symbol,
        "summary": (
            {
                "quantity": _q8(pos.quantity),
                "brokers": {k: _q8(v) for k, v in pos.brokers.items()},
                "cost_basis_fifo_base": _q2(pos.cost_basis_fifo_base),
                "avg_cost_fifo_base": _q2(pos.avg_cost_fifo_base),
                "cost_basis_avg_base": _q2(pos.cost_basis_avg_base),
                "avg_cost_avg_base": _q2(pos.avg_cost_avg_base),
                "current_price_native": _q8(pos.current_price_native),
                "price_currency": pos.price_currency,
                "market_value_base": _q2(pos.market_value_base),
                "unrealized_pnl_fifo_base": _q2(pos.unrealized_pnl_fifo_base),
                "unrealized_pnl_pct": _q2(pos.unrealized_pnl_pct),
                "daily_change_base": _q2(d_base),
                "daily_change_pct": _q2(d_pct),
                "asset_return_base": _q2(pos.asset_return_base),
                "fx_impact_base": _q2(pos.fx_impact_base),
                "realized_pnl_base": _q2(pos.realized_pnl_base),
                "dividends_base": _q2(pos.dividends_base),
                "fees_base": _q2(pos.fees_base),
                "weight_pct": _q2(pos.weight_pct),
            }
            if pos
            else None
        ),
        "open_lots": (
            [
                {
                    "acquired_at": lot.acquired_at.isoformat(),
                    "broker": lot.broker,
                    "quantity": _q8(lot.quantity),
                    "cost_basis_base": _q2(lot.cost_basis_base),
                    "unit_cost_base": _q2(lot.cost_basis_base / lot.quantity)
                    if lot.quantity > 0
                    else "0.00",
                }
                for lot in pos.open_lots
            ]
            if pos
            else []
        ),
        "price_history": [
            {
                "date": pr.price_date.isoformat(),
                "close": str(pr.close_price.quantize(Decimal("0.0001"))),
            }
            for pr in price_rows[-260:]
        ],
        "transactions": [
            {
                "id": str(tx.id),
                "executed_at": tx.executed_at.isoformat(),
                "broker": brk,
                "tx_type": tx.tx_type,
                "quantity": _q8(tx.quantity),
                "unit_price": _q8(tx.unit_price) if tx.unit_price is not None else None,
                "gross_amount": _q2(tx.gross_amount),
                "fee": _q2(tx.fee),
                "currency": tx.currency,
            }
            for tx, brk in tx_rows
        ],
    }


async def sync_all_market_data(db: AsyncSession, base_currency: str = "EUR") -> dict[str, Any]:
    """Synchronize FX rates, daily asset prices, reference benchmarks, and asset metadata."""
    assets = (await db.execute(select(Asset))).scalars().all()
    currencies = {a.currency for a in assets if a.currency} | {"USD", "CAD", "GBP", "CHF"}
    fx_res = await sync_fx_rates(db, currencies, base_currency=base_currency)
    price_res = await sync_asset_prices(db, list(assets), range_str="1y")
    bench_res = await sync_benchmarks(db, range_str="2y")
    meta_res = await sync_asset_metadata(db, list(assets))
    return {"fx": fx_res, "prices": price_res, "benchmarks": bench_res, "metadata": meta_res}
