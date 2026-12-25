"""Market data & FX rate synchronization backed by PostgreSQL caches.

Sources (zero API key required):
- Frankfurter (ECB reference rates) for daily historical & latest FX rates
- Yahoo Finance chart/search endpoints for stock, ETF, and crypto prices
"""

from __future__ import annotations

import asyncio
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.asset import Asset
from app.models.market import FxRate, PriceHistory
from app.models.preferences import BenchmarkHistory

BENCHMARK_DEFINITIONS: list[tuple[str, str]] = [
    ("^GSPC", "S&P 500"),
    ("^NDX", "NASDAQ 100"),
    ("URTH", "MSCI World"),
    ("BTC-USD", "Bitcoin"),
]

YAHOO_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) TrackIt/0.2",
    "Accept": "application/json",
}

YAHOO_PROFILE_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "*/*",
}

YAHOO_SECTOR_MAP: dict[str, str] = {
    "technology": "Technology",
    "financial_services": "Financial Services",
    "financial services": "Financial Services",
    "healthcare": "Healthcare",
    "consumer_cyclical": "Consumer Cyclical",
    "consumer cyclical": "Consumer Cyclical",
    "industrials": "Industrials",
    "communication_services": "Communication Services",
    "communication services": "Communication Services",
    "consumer_defensive": "Consumer Defensive",
    "consumer defensive": "Consumer Defensive",
    "energy": "Energy",
    "basic_materials": "Basic Materials",
    "basic materials": "Basic Materials",
    "utilities": "Utilities",
    "realestate": "Real Estate",
    "real_estate": "Real Estate",
    "real estate": "Real Estate",
}

EXCHANGE_SUFFIX: dict[str, str] = {
    "TSE": ".TO",
    "TSX": ".TO",
    "TSXV": ".V",
    "LSE": ".L",
    "AEB": ".AS",
    "SBF": ".PA",
    "IBIS": ".DE",
    "XETRA": ".DE",
    "BM": ".MC",
}

# Known European ISIN/ETF hints where Yahoo search may return non-EUR venues first
PREFERRED_EXCHANGE_SUFFIXES = (".DE", ".AS", ".PA", ".MC", ".MI", ".TO", ".L")


async def sync_fx_rates(
    db: AsyncSession,
    currencies: set[str],
    *,
    base_currency: str = "EUR",
    start_date: date | None = None,
    end_date: date | None = None,
) -> dict[str, Any]:
    """Fetch historical and latest FX rates from Frankfurter (ECB) into fx_rates."""
    base = base_currency.upper()
    quotes = sorted({c.upper() for c in currencies if c and c.upper() != base and len(c) == 3})
    if not quotes:
        return {"synced": 0, "pairs": [], "warnings": []}

    end = end_date or datetime.now(UTC).date()
    start = start_date or (end - timedelta(days=800))
    symbols = ",".join(quotes)
    url = f"https://api.frankfurter.dev/v1/{start.isoformat()}..{end.isoformat()}"
    warnings: list[str] = []
    synced = 0

    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.get(url, params={"base": base, "symbols": symbols})
            resp.raise_for_status()
            payload = resp.json()
    except Exception as exc:
        warnings.append(f"Frankfurter FX sync failed ({exc}); falling back to Yahoo FX pairs.")
        return await _sync_fx_via_yahoo(db, base, quotes, warnings)

    rates_by_date: dict[str, dict[str, Any]] = payload.get("rates", {})
    rows: list[dict[str, Any]] = []
    for date_str, day_rates in rates_by_date.items():
        rate_dt = date.fromisoformat(date_str)
        for quote_ccy, val in day_rates.items():
            if val is None:
                continue
            r_base_to_quote = Decimal(str(val))
            if r_base_to_quote <= 0:
                continue
            # Store BOTH directions so conversions are always O(1)
            rows.append(
                {
                    "base_currency": base,
                    "quote_currency": quote_ccy.upper(),
                    "rate_date": rate_dt,
                    "rate": r_base_to_quote,
                    "source": "ecb_frankfurter",
                }
            )
            rows.append(
                {
                    "base_currency": quote_ccy.upper(),
                    "quote_currency": base,
                    "rate_date": rate_dt,
                    "rate": Decimal("1") / r_base_to_quote,
                    "source": "ecb_frankfurter",
                }
            )

    if rows:
        # Chunk upserts to stay comfortably below PostgreSQL bind parameter limit
        for i in range(0, len(rows), 500):
            chunk = rows[i : i + 500]
            stmt = pg_insert(FxRate).values(chunk)
            stmt = stmt.on_conflict_do_update(
                constraint="uq_fx_pair_date",
                set_={"rate": stmt.excluded.rate, "source": stmt.excluded.source},
            )
            await db.execute(stmt)
        await db.commit()
        synced = len(rows)

    return {"synced": synced, "pairs": quotes, "warnings": warnings}


async def _sync_fx_via_yahoo(
    db: AsyncSession,
    base: str,
    quotes: list[str],
    warnings: list[str],
) -> dict[str, Any]:
    synced = 0
    async with httpx.AsyncClient(timeout=15.0, headers=YAHOO_HEADERS) as client:
        for quote in quotes:
            symbol = f"{base}{quote}=X"
            try:
                pts = await _fetch_yahoo_chart(client, symbol, range_str="2y")
            except Exception as exc:
                warnings.append(f"Yahoo FX {symbol} failed: {exc}")
                continue
            rows = []
            for p_date, p_close, _ in pts:
                if p_close <= 0:
                    continue
                rows.append(
                    {
                        "base_currency": base,
                        "quote_currency": quote,
                        "rate_date": p_date,
                        "rate": p_close,
                        "source": "yahoo_fx",
                    }
                )
                rows.append(
                    {
                        "base_currency": quote,
                        "quote_currency": base,
                        "rate_date": p_date,
                        "rate": Decimal("1") / p_close,
                        "source": "yahoo_fx",
                    }
                )
            if rows:
                stmt = pg_insert(FxRate).values(rows)
                stmt = stmt.on_conflict_do_update(
                    constraint="uq_fx_pair_date",
                    set_={"rate": stmt.excluded.rate, "source": stmt.excluded.source},
                )
                await db.execute(stmt)
                synced += len(rows)
    if synced:
        await db.commit()
    return {"synced": synced, "pairs": quotes, "warnings": warnings}


async def _fetch_yahoo_chart(
    client: httpx.AsyncClient,
    symbol: str,
    range_str: str = "1y",
) -> list[tuple[date, Decimal, str]]:
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
    resp = await client.get(url, params={"interval": "1d", "range": range_str})
    resp.raise_for_status()
    data = resp.json()
    results = data.get("chart", {}).get("result") or []
    if not results:
        return []

    item = results[0]
    meta = item.get("meta", {})
    currency = (meta.get("currency") or "USD").upper()
    timestamps = item.get("timestamp") or []
    closes = (item.get("indicators", {}).get("quote") or [{}])[0].get("close") or []

    out: list[tuple[date, Decimal, str]] = []
    for ts, close in zip(timestamps, closes, strict=False):
        if ts is None or close is None:
            continue
        p_date = datetime.fromtimestamp(ts, tz=UTC).date()
        p_val = Decimal(str(close))
        if currency == "GBP" and symbol.endswith(".L"):
            # Skip un-normalized GBX/GBP ambiguity; Yahoo returns GBp for pence
            pass
        if meta.get("currency") == "GBp":
            p_val = p_val / Decimal("100")
            currency = "GBP"
        out.append((p_date, p_val, currency))
    return out


# Known European UCITS ETF overrides where Yahoo's ISIN search can pick an empty/wrong venue
ISIN_SYMBOL_OVERRIDES: dict[str, str] = {
    "IE000716YHJ7": "FWIA.DE",  # Invesco FTSE All-World UCITS ETF Acc (XETRA, EUR)
    "IE000M7V94E1": "NUKL.DE",  # VanEck Uranium & Nuclear Tech UCITS ETF (XETRA, EUR)
    "IE00063FT9K6": "COPM.AS",  # iShares Copper Miners UCITS ETF (Euronext AMS)
    "IE000YU9K6K2": "JEDI.DE",  # VanEck Space Innovators UCITS ETF (XETRA, EUR)
    "IE00B441G979": "IWDE.AS",  # iShares MSCI World EUR Hedged UCITS ETF (Euronext AMS)
    "IE00B43VDT70": "8PSB.DE",  # Invesco Physical Silver ETC (XETRA, EUR)
}


async def _search_yahoo_candidates(client: httpx.AsyncClient, asset: Asset) -> list[str]:
    """Return ordered list of candidate Yahoo Finance symbols for an asset."""
    candidates: list[str] = []

    if asset.market_symbol and not asset.market_symbol.endswith(".SG"):
        candidates.append(asset.market_symbol)

    if asset.isin and asset.isin in ISIN_SYMBOL_OVERRIDES:
        candidates.append(ISIN_SYMBOL_OVERRIDES[asset.isin])

    if asset.asset_class == "CRYPTO" and asset.ticker:
        candidates.append(f"{asset.ticker.upper()}-{asset.currency.upper()}")

    if asset.ticker and asset.exchange and asset.exchange.upper() in EXCHANGE_SUFFIX:
        candidates.append(f"{asset.ticker.upper()}{EXCHANGE_SUFFIX[asset.exchange.upper()]}")

    if asset.ticker and asset.currency == "USD" and asset.isin and asset.isin.startswith("US"):
        candidates.append(asset.ticker.upper())

    query = asset.isin or asset.ticker or asset.name
    if query and not query.startswith("ZZ"):
        try:
            resp = await client.get(
                "https://query1.finance.yahoo.com/v1/finance/search",
                params={"q": query, "quotesCount": 8, "newsCount": 0},
            )
            resp.raise_for_status()
            quotes = resp.json().get("quotes") or []
            syms = [str(q.get("symbol") or "") for q in quotes if q.get("symbol")]
            if asset.currency == "EUR":
                preferred = [s for s in syms if s.endswith((".DE", ".AS", ".PA", ".MC", ".MI"))]
                others = [s for s in syms if s not in preferred and not s.endswith(".SG")]
                candidates.extend(preferred + others)
            elif asset.currency == "CAD":
                preferred = [s for s in syms if s.endswith((".TO", ".V"))]
                others = [s for s in syms if s not in preferred]
                candidates.extend(preferred + others)
            else:
                candidates.extend(syms)
        except Exception:
            pass

    if asset.ticker:
        candidates.append(asset.ticker.upper())

    # Deduplicate preserving order
    seen: set[str] = set()
    return [c for c in candidates if c and not (c in seen or seen.add(c))]


async def sync_asset_prices(
    db: AsyncSession,
    assets: list[Asset],
    *,
    range_str: str = "1y",
    concurrency: int = 5,
) -> dict[str, Any]:
    """Resolve Yahoo Finance symbols and cache daily closing prices in price_history."""
    tradeable = [a for a in assets if a.asset_class != "CASH"]
    sem = asyncio.Semaphore(concurrency)
    synced_assets = 0
    total_rows = 0
    failed: list[dict[str, str]] = []
    pending_rows: list[dict[str, Any]] = []

    async with httpx.AsyncClient(timeout=15.0, headers=YAHOO_HEADERS) as client:

        async def _worker(asset: Asset) -> None:
            nonlocal synced_assets, total_rows
            async with sem:
                label = asset.ticker or asset.isin or asset.name
                candidates = await _search_yahoo_candidates(client, asset)
                if not candidates:
                    failed.append({"asset": label, "reason": "no_symbol"})
                    return

                sym: str | None = None
                pts: list[tuple[date, Decimal, str]] = []
                last_err = "empty"
                for cand in candidates[:6]:
                    try:
                        fetched = await _fetch_yahoo_chart(client, cand, range_str=range_str)
                        if fetched:
                            sym = cand
                            pts = fetched
                            break
                        last_err = f"empty:{cand}"
                    except Exception as exc:
                        last_err = f"{cand}:{exc}"
                        continue

                if not sym or not pts:
                    failed.append({"asset": label, "reason": last_err})
                    return

                # Cache resolved symbol on Asset
                if asset.market_symbol != sym:
                    asset.market_symbol = sym

                # Deduplicate by date keeping last point per day
                by_day: dict[date, tuple[Decimal, str]] = {d: (p, c) for d, p, c in pts}
                for p_date, (p_val, p_ccy) in by_day.items():
                    pending_rows.append(
                        {
                            "asset_id": asset.id,
                            "price_date": p_date,
                            "close_price": p_val,
                            "currency": p_ccy,
                            "source": f"yahoo:{sym}",
                        }
                    )
                synced_assets += 1
                total_rows += len(by_day)

        await asyncio.gather(*(_worker(a) for a in tradeable))

    for i in range(0, len(pending_rows), 500):
        chunk = pending_rows[i : i + 500]
        stmt = pg_insert(PriceHistory).values(chunk)
        stmt = stmt.on_conflict_do_update(
            constraint="uq_price_asset_date",
            set_={
                "close_price": stmt.excluded.close_price,
                "currency": stmt.excluded.currency,
                "source": stmt.excluded.source,
            },
        )
        await db.execute(stmt)

    await db.commit()
    return {
        "assets_total": len(tradeable),
        "assets_synced": synced_assets,
        "price_rows_upserted": total_rows,
        "failed_count": len(failed),
        "failed": failed[:25],
    }


async def sync_benchmarks(
    db: AsyncSession,
    *,
    range_str: str = "2y",
) -> dict[str, Any]:
    """Fetch historical closes for reference indices into benchmark_history."""
    synced = 0
    rows: list[dict[str, Any]] = []
    warnings: list[str] = []

    async with httpx.AsyncClient(timeout=15.0, headers=YAHOO_HEADERS) as client:
        for sym, name in BENCHMARK_DEFINITIONS:
            try:
                pts = await _fetch_yahoo_chart(client, sym, range_str=range_str)
            except Exception as exc:
                warnings.append(f"Benchmark {sym} failed: {exc}")
                continue
            by_day = {d: (p, c) for d, p, c in pts}
            for p_date, (p_val, p_ccy) in by_day.items():
                rows.append(
                    {
                        "symbol": sym,
                        "name": name,
                        "price_date": p_date,
                        "close_price": p_val,
                        "currency": p_ccy,
                    }
                )
            synced += 1

    for i in range(0, len(rows), 500):
        chunk = rows[i : i + 500]
        stmt = pg_insert(BenchmarkHistory).values(chunk)
        stmt = stmt.on_conflict_do_update(
            constraint="uq_benchmark_symbol_date",
            set_={
                "close_price": stmt.excluded.close_price,
                "currency": stmt.excluded.currency,
                "name": stmt.excluded.name,
            },
        )
        await db.execute(stmt)
    if rows:
        await db.commit()

    return {"benchmarks_synced": synced, "rows_upserted": len(rows), "warnings": warnings}


async def _fetch_yahoo_crumb(client: httpx.AsyncClient) -> str:
    """Obtain Yahoo Finance session cookie and crumb (requires Accept: */*)."""
    await client.get("https://fc.yahoo.com")
    resp = await client.get("https://query1.finance.yahoo.com/v1/test/getcrumb")
    resp.raise_for_status()
    crumb = resp.text.strip()
    if not crumb:
        raise ValueError("Yahoo Finance returned an empty crumb.")
    return crumb


def normalize_yahoo_sector(raw_sector: str | None) -> str | None:
    """Normalize Yahoo snake_case or title-case sector names to canonical keys."""
    if not raw_sector:
        return None
    cleaned = raw_sector.strip()
    if not cleaned:
        return None
    return YAHOO_SECTOR_MAP.get(cleaned.lower(), cleaned)


async def sync_asset_metadata(
    db: AsyncSession,
    assets: list[Asset],
    *,
    force: bool = False,
    stale_days: int = 30,
) -> dict[str, Any]:
    """Fetch and cache sector, industry, country, and ETF look-through weights from Yahoo."""
    now = datetime.now(UTC)
    stale_cutoff = now - timedelta(days=stale_days)

    updated = 0
    skipped = 0
    warnings: list[str] = []
    to_fetch: list[Asset] = []

    for asset in assets:
        if asset.asset_class == "CASH":
            skipped += 1
            continue

        updated_at = asset.metadata_updated_at
        if updated_at is not None and updated_at.tzinfo is None:
            updated_at = updated_at.replace(tzinfo=UTC)
        if not force and updated_at is not None and updated_at >= stale_cutoff:
            skipped += 1
            continue

        if asset.asset_class == "CRYPTO":
            asset.sector = "Crypto"
            asset.country = "Global"
            asset.metadata_updated_at = now
            updated += 1
            continue

        if not asset.market_symbol:
            skipped += 1
            continue

        to_fetch.append(asset)

    if to_fetch:
        sem = asyncio.Semaphore(4)
        async with httpx.AsyncClient(
            timeout=15.0,
            headers=YAHOO_PROFILE_HEADERS,
            follow_redirects=True,
        ) as client:
            try:
                crumb = await _fetch_yahoo_crumb(client)
            except Exception as exc:
                warnings.append(f"Yahoo crumb fetch failed: {exc}")
                if updated:
                    await db.commit()
                return {"updated": updated, "skipped": skipped, "warnings": warnings}

            async def _fetch_one(asset: Asset) -> tuple[Asset, dict[str, Any] | None, str | None]:
                sym = asset.market_symbol or ""
                async with sem:
                    try:
                        resp = await client.get(
                            f"https://query2.finance.yahoo.com/v10/finance/quoteSummary/{sym}",
                            params={
                                "modules": "assetProfile,topHoldings,fundProfile",
                                "crumb": crumb,
                            },
                        )
                        if resp.status_code == 404:
                            return asset, None, None
                        resp.raise_for_status()
                        results = resp.json().get("quoteSummary", {}).get("result") or []
                        return asset, (results[0] if results else None), None
                    except Exception as exc:
                        return asset, None, f"{sym}: {exc}"

            fetched = await asyncio.gather(*(_fetch_one(a) for a in to_fetch))

        for asset, data, err in fetched:
            if err:
                warnings.append(err)
                continue

            if not data:
                # Classify physical commodity ETCs if Yahoo has no profile module
                upper_name = (asset.name or "").upper()
                if any(tok in upper_name for tok in ("PHYSICAL", "SILVER", "GOLD", "ETC")):
                    asset.sector = "Commodities"
                    asset.country = "Global"
                    asset.metadata_updated_at = now
                    updated += 1
                else:
                    skipped += 1
                continue

            ap = data.get("assetProfile") or {}
            fp = data.get("fundProfile") or {}
            th = data.get("topHoldings") or {}

            sector = normalize_yahoo_sector(ap.get("sector"))
            industry = str(ap["industry"]).strip()[:120] if ap.get("industry") else None
            country = str(ap["country"]).strip()[:64] if ap.get("country") else None
            family = str(fp["family"]).strip()[:120] if fp.get("family") else None

            sector_weights: dict[str, float] = {}
            for entry in th.get("sectorWeightings") or []:
                if not isinstance(entry, dict):
                    continue
                for raw_key, val_obj in entry.items():
                    raw_val = val_obj.get("raw") if isinstance(val_obj, dict) else None
                    if raw_val is None:
                        continue
                    try:
                        w = float(raw_val)
                    except (TypeError, ValueError):
                        continue
                    if w > 0:
                        canon = normalize_yahoo_sector(raw_key) or raw_key
                        sector_weights[canon] = round(sector_weights.get(canon, 0.0) + w, 6)

            top_holdings: list[dict[str, Any]] = []
            for h in th.get("holdings") or []:
                if not isinstance(h, dict):
                    continue
                pct_obj = h.get("holdingPercent")
                raw_pct = pct_obj.get("raw") if isinstance(pct_obj, dict) else None
                if raw_pct is None:
                    continue
                try:
                    w = float(raw_pct)
                except (TypeError, ValueError):
                    continue
                if w <= 0:
                    continue
                top_holdings.append(
                    {
                        "symbol": str(h.get("symbol") or "").strip(),
                        "name": str(h.get("holdingName") or h.get("symbol") or "").strip(),
                        "weight": round(w, 6),
                    }
                )

            if sector:
                asset.sector = sector
            if industry:
                asset.industry = industry
            if country:
                asset.country = country
            if family:
                asset.fund_family = family
            if sector_weights:
                asset.sector_weights = sector_weights
            if top_holdings:
                asset.top_holdings = top_holdings

            if not (sector or country or sector_weights or top_holdings):
                upper_name = (asset.name or "").upper()
                if any(tok in upper_name for tok in ("PHYSICAL", "SILVER", "GOLD", "ETC")):
                    asset.sector = "Commodities"
                    asset.country = "Global"

            asset.metadata_updated_at = now
            updated += 1

    if updated:
        await db.commit()

    return {"updated": updated, "skipped": skipped, "warnings": warnings[:25]}


async def load_fx_lookup(db: AsyncSession) -> dict[tuple[str, str], list[tuple[date, Decimal]]]:
    """Load all cached FX rates sorted by date for fast in-memory conversion."""
    rows = (
        await db.execute(
            select(FxRate.base_currency, FxRate.quote_currency, FxRate.rate_date, FxRate.rate)
            .order_by(FxRate.rate_date.asc())
        )
    ).all()
    table: dict[tuple[str, str], list[tuple[date, Decimal]]] = {}
    for base, quote, r_date, rate in rows:
        table.setdefault((base, quote), []).append((r_date, rate))
    return table
