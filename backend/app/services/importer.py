import uuid
from collections import Counter
from datetime import timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import owner_filter
from app.models.asset import Asset
from app.models.import_batch import ImportBatch
from app.models.portfolio import BrokerAccount, Portfolio
from app.models.snapshot import CashSnapshotRecord, PositionSnapshotRecord
from app.models.transaction import Transaction
from app.parsers.base import (
    AssetClass,
    BrokerType,
    ParsedTransaction,
    ParseResult,
)
from app.parsers.registry import detect_parser, get_parser


def find_crypto_overlaps(
    candidate_txs: list[ParsedTransaction],
    reference_txs: list[tuple[str, str, Any, Decimal]],
    *,
    day_window: int = 2,
    qty_tolerance_ratio: Decimal = Decimal("0.02"),
) -> list[int]:
    """Return indices in candidate_txs that likely match a transaction in reference_txs.

    Each reference tuple is (ticker, tx_type, executed_at, quantity).
    Used to avoid double-counting Revolut X crypto lots that also appear in
    Revolut consolidated statements (with day-only date precision and net-of-spread qty).
    """
    matched_indices: set[int] = set()
    window = timedelta(days=day_window)

    # 1. Direct 1-to-1 match (same ticker, type, date window, and quantity within tolerance)
    for idx, tx in enumerate(candidate_txs):
        if tx.asset_class != AssetClass.CRYPTO or not tx.ticker or tx.quantity <= 0:
            continue
        for ref_ticker, ref_type, ref_dt, ref_qty in reference_txs:
            if ref_ticker != tx.ticker or ref_type != tx.tx_type.value:
                continue
            if abs(tx.executed_at - ref_dt) > window:
                continue
            if ref_qty <= 0:
                continue
            diff_ratio = abs(tx.quantity - ref_qty) / ref_qty
            if diff_ratio <= qty_tolerance_ratio:
                matched_indices.add(idx)
                break

    # 2. Grouped FIFO-lot match: Revolut consolidated splits a single sale order into
    # multiple FIFO lot rows on the same calendar date whose quantities sum to the order.
    grouped: dict[tuple[str, str, Any], list[int]] = {}
    for idx, tx in enumerate(candidate_txs):
        if idx in matched_indices or tx.asset_class != AssetClass.CRYPTO or not tx.ticker:
            continue
        if tx.quantity <= 0:
            continue
        key = (tx.ticker, tx.tx_type.value, tx.executed_at.date())
        grouped.setdefault(key, []).append(idx)

    for (ticker, tx_type, tx_date), indices in grouped.items():
        if len(indices) < 2:
            continue
        group_sum = sum((candidate_txs[i].quantity for i in indices), Decimal("0"))
        for ref_ticker, ref_type, ref_dt, ref_qty in reference_txs:
            if ref_ticker != ticker or ref_type != tx_type or ref_qty <= 0:
                continue
            if abs((tx_date - ref_dt.date()).days) > day_window:
                continue
            if abs(group_sum - ref_qty) / ref_qty <= qty_tolerance_ratio:
                matched_indices.update(indices)
                break

    return sorted(matched_indices)


def parse_uploaded_statement(
    filename: str,
    content: bytes,
    broker_override: BrokerType | None = None,
) -> ParseResult:
    """Detect or select the parser and parse statement bytes."""
    parser = get_parser(broker_override) if broker_override else detect_parser(filename, content)
    if parser is None:
        raise ValueError(
            f"Could not detect a supported broker format for file {filename!r}."
        )
    return parser.parse(content, filename)


async def get_or_create_default_portfolio(
    db: AsyncSession, owner_id: uuid.UUID | None = None
) -> Portfolio:
    result = await db.execute(
        select(Portfolio)
        .where(owner_filter(Portfolio.owner_id, owner_id))
        .order_by(Portfolio.created_at.asc())
        .limit(1)
    )
    portfolio = result.scalar_one_or_none()
    if portfolio is None:
        portfolio = Portfolio(owner_id=owner_id, name="Principal", base_currency="EUR")
        db.add(portfolio)
        await db.flush()
    return portfolio


async def get_or_create_broker_account(
    db: AsyncSession,
    broker: BrokerType,
    portfolio_id: uuid.UUID | None = None,
    label: str = "Default",
    owner_id: uuid.UUID | None = None,
) -> BrokerAccount:
    if portfolio_id is None:
        portfolio = await get_or_create_default_portfolio(db, owner_id=owner_id)
        portfolio_id = portfolio.id

    stmt = select(BrokerAccount).where(
        BrokerAccount.portfolio_id == portfolio_id,
        BrokerAccount.broker == broker.value,
        BrokerAccount.label == label,
    )
    account = (await db.execute(stmt)).scalar_one_or_none()
    if account is None:
        account = BrokerAccount(
            portfolio_id=portfolio_id,
            broker=broker.value,
            label=label,
            account_currency="EUR",
        )
        db.add(account)
        await db.flush()
    return account


async def resolve_asset(
    db: AsyncSession,
    *,
    isin: str | None,
    ticker: str | None,
    name: str | None,
    asset_class: AssetClass,
    currency: str,
    exchange: str | None = None,
    conid: str | None = None,
    cache: dict[str, Asset] | None = None,
) -> Asset | None:
    """Resolve an existing Asset or create a new one (ISIN first, then ticker+class)."""
    if asset_class == AssetClass.CASH and not isin and not ticker:
        return None
    if not isin and not ticker:
        return None

    key = f"isin:{isin}" if isin else f"t:{asset_class.value}:{ticker}"
    if cache is not None and key in cache:
        return cache[key]

    asset: Asset | None = None
    if isin:
        asset = (await db.execute(select(Asset).where(Asset.isin == isin))).scalar_one_or_none()
    if asset is None and ticker:
        stmt = select(Asset).where(
            Asset.ticker == ticker,
            Asset.asset_class == asset_class.value,
            Asset.isin.is_(None),
        )
        asset = (await db.execute(stmt)).scalar_one_or_none()

    if asset is None:
        asset = Asset(
            isin=isin,
            ticker=ticker,
            name=(name or ticker or isin or "Unknown")[:200],
            asset_class=asset_class.value,
            currency=currency,
            exchange=exchange,
            conid=conid,
        )
        db.add(asset)
        await db.flush()
    else:
        if name and asset.name == asset.ticker:
            asset.name = name[:200]
        if exchange and not asset.exchange:
            asset.exchange = exchange
        if conid and not asset.conid:
            asset.conid = conid

    if cache is not None:
        cache[key] = asset
    return asset


async def _load_existing_fingerprints(
    db: AsyncSession, broker_account_id: uuid.UUID
) -> set[str]:
    stmt = select(Transaction.fingerprint).where(
        Transaction.broker_account_id == broker_account_id
    )
    rows = (await db.execute(stmt)).scalars().all()
    return set(rows)


async def _load_cross_broker_crypto_refs(
    db: AsyncSession, portfolio_id: uuid.UUID, exclude_broker: BrokerType
) -> list[tuple[str, str, Any, Decimal]]:
    target_broker = (
        BrokerType.REVOLUT_X.value
        if exclude_broker == BrokerType.REVOLUT
        else BrokerType.REVOLUT.value
    )
    stmt = (
        select(Asset.ticker, Transaction.tx_type, Transaction.executed_at, Transaction.quantity)
        .join(BrokerAccount, BrokerAccount.id == Transaction.broker_account_id)
        .join(Asset, Asset.id == Transaction.asset_id)
        .where(
            BrokerAccount.portfolio_id == portfolio_id,
            BrokerAccount.broker == target_broker,
            Transaction.asset_class == AssetClass.CRYPTO.value,
        )
    )
    rows = (await db.execute(stmt)).all()
    return [(r[0], r[1], r[2], r[3]) for r in rows if r[0]]


def compute_batch_fingerprints(
    broker: BrokerType, txs: list[ParsedTransaction]
) -> list[str]:
    """Assign deterministic occurrence-aware fingerprints for a parsed statement.

    Rows with `external_id` hash strictly by ID (duplicate IDs collapse). Rows without
    `external_id` increment `occurrence_index` per identical base signature so legitimate
    same-second fills are preserved while keeping `occurrence_index=0` backwards-compatible
    with existing ledger rows and re-imports 100% idempotent.
    """
    counts: Counter[str] = Counter()
    fps: list[str] = []
    for tx in txs:
        base_fp = tx.compute_fingerprint(broker, occurrence_index=0)
        if tx.external_id:
            fps.append(base_fp)
            continue
        occ = counts[base_fp]
        counts[base_fp] += 1
        fps.append(base_fp if occ == 0 else tx.compute_fingerprint(broker, occurrence_index=occ))
    return fps


async def preview_statement(
    db: AsyncSession,
    filename: str,
    content: bytes,
    broker_override: BrokerType | None = None,
    portfolio_id: uuid.UUID | None = None,
    owner_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    """Parse and inspect a statement against the database without modifying any rows."""
    parsed = parse_uploaded_statement(filename, content, broker_override)
    if portfolio_id:
        portfolio = (
            await db.execute(
                select(Portfolio).where(
                    Portfolio.id == portfolio_id, owner_filter(Portfolio.owner_id, owner_id)
                )
            )
        ).scalar_one_or_none()
    else:
        portfolio = await get_or_create_default_portfolio(db, owner_id=owner_id)
    existing_fps: set[str] = set()
    overlap_indices: list[int] = []

    if portfolio is not None:
        acc_stmt = select(BrokerAccount).where(
            BrokerAccount.portfolio_id == portfolio.id,
            BrokerAccount.broker == parsed.broker.value,
            BrokerAccount.label == "Default",
        )
        account = (await db.execute(acc_stmt)).scalar_one_or_none()
        if account is not None:
            existing_fps = await _load_existing_fingerprints(db, account.id)

        if parsed.broker in (BrokerType.REVOLUT, BrokerType.REVOLUT_X):
            refs = await _load_cross_broker_crypto_refs(db, portfolio.id, parsed.broker)
            if refs:
                overlap_indices = find_crypto_overlaps(parsed.transactions, refs)

    seen_in_file: set[str] = set()
    new_count = 0
    dup_count = 0
    banking_count = 0
    type_counts: Counter[str] = Counter()
    batch_fps = compute_batch_fingerprints(parsed.broker, parsed.transactions)

    for tx, fp in zip(parsed.transactions, batch_fps, strict=True):
        type_counts[tx.tx_type.value] += 1
        if tx.is_banking_activity:
            banking_count += 1
        if fp in existing_fps or fp in seen_in_file:
            dup_count += 1
        else:
            seen_in_file.add(fp)
            new_count += 1

    return {
        "broker": parsed.broker.value,
        "source_filename": parsed.source_filename,
        "total_parsed": len(parsed.transactions),
        "new_count": new_count,
        "duplicate_count": dup_count,
        "banking_activity_count": banking_count,
        "skipped_rows": parsed.skipped_rows,
        "by_tx_type": dict(type_counts),
        "position_snapshots_count": len(parsed.position_snapshots),
        "cash_snapshots_count": len(parsed.cash_snapshots),
        "cross_broker_crypto_overlaps": len(overlap_indices),
        "fx_rates_count": len(parsed.fx_rates),
        "warnings": parsed.warnings,
    }


async def commit_statement(
    db: AsyncSession,
    filename: str,
    content: bytes,
    *,
    broker_override: BrokerType | None = None,
    include_banking: bool = True,
    skip_overlapping_revolut_crypto: bool = True,
    portfolio_id: uuid.UUID | None = None,
    owner_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    """Parse and idempotently persist a statement into the Canonical Ledger."""
    parsed = parse_uploaded_statement(filename, content, broker_override)
    account = await get_or_create_broker_account(
        db, parsed.broker, portfolio_id=portfolio_id, owner_id=owner_id
    )
    existing_fps = await _load_existing_fingerprints(db, account.id)

    overlap_set: set[int] = set()
    if skip_overlapping_revolut_crypto and parsed.broker == BrokerType.REVOLUT:
        refs = await _load_cross_broker_crypto_refs(db, account.portfolio_id, parsed.broker)
        if refs:
            overlap_set = set(find_crypto_overlaps(parsed.transactions, refs))

    warnings = list(parsed.warnings)
    if parsed.broker == BrokerType.REVOLUT_X:
        rev_refs = await _load_cross_broker_crypto_refs(db, account.portfolio_id, parsed.broker)
        if rev_refs:
            rev_overlaps = find_crypto_overlaps(parsed.transactions, rev_refs)
            if rev_overlaps:
                warnings.append(
                    f"Se detectaron {len(rev_overlaps)} operaciones de Revolut X que coinciden "
                    "con filas cripto ya importadas desde Revolut consolidado. "
                    "Importa primero Revolut X o deshaz el lote consolidado para evitar duplicados."
                )
    if overlap_set:
        warnings.append(
            f"Skipped {len(overlap_set)} Revolut consolidated crypto row(s) that matched "
            "existing Revolut X transactions."
        )

    batch = ImportBatch(
        broker_account_id=account.id,
        broker=parsed.broker.value,
        source_filename=parsed.source_filename[:255],
        status="processing",
        skipped_count=parsed.skipped_rows,
        warnings=warnings,
        broker_metadata=parsed.broker_metadata,
    )
    db.add(batch)
    await db.flush()

    asset_cache: dict[str, Asset] = {}
    inserted = 0
    duplicates = 0
    skipped = parsed.skipped_rows
    seen_in_file: set[str] = set()
    batch_fps = compute_batch_fingerprints(parsed.broker, parsed.transactions)

    for idx, (tx, fp) in enumerate(zip(parsed.transactions, batch_fps, strict=True)):
        if idx in overlap_set:
            skipped += 1
            continue
        if not include_banking and tx.is_banking_activity:
            skipped += 1
            continue

        if fp in existing_fps or fp in seen_in_file:
            duplicates += 1
            continue
        seen_in_file.add(fp)

        asset = await resolve_asset(
            db,
            isin=tx.isin,
            ticker=tx.ticker,
            name=tx.asset_name,
            asset_class=tx.asset_class,
            currency=tx.price_currency or tx.currency,
            cache=asset_cache,
        )

        db.add(
            Transaction(
                broker_account_id=account.id,
                import_batch_id=batch.id,
                asset_id=asset.id if asset else None,
                fingerprint=fp,
                external_id=tx.external_id,
                executed_at=tx.executed_at,
                tx_type=tx.tx_type.value,
                asset_class=tx.asset_class.value,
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
                notes=tx.notes,
                raw_metadata=tx.raw_metadata,
            )
        )
        inserted += 1

    snapshot_count = 0
    for snap in parsed.position_snapshots:
        asset = await resolve_asset(
            db,
            isin=snap.isin,
            ticker=snap.ticker,
            name=snap.asset_name,
            asset_class=snap.asset_class,
            currency=snap.currency,
            exchange=snap.exchange,
            conid=snap.conid,
            cache=asset_cache,
        )
        db.add(
            PositionSnapshotRecord(
                broker_account_id=account.id,
                import_batch_id=batch.id,
                asset_id=asset.id if asset else None,
                as_of=snap.as_of,
                asset_class=snap.asset_class.value,
                isin=snap.isin,
                ticker=snap.ticker,
                asset_name=snap.asset_name,
                quantity=snap.quantity,
                cost_price=snap.cost_price,
                cost_basis=snap.cost_basis,
                close_price=snap.close_price,
                market_value=snap.market_value,
                unrealized_pnl=snap.unrealized_pnl,
                currency=snap.currency,
            )
        )
        snapshot_count += 1

    for cash in parsed.cash_snapshots:
        db.add(
            CashSnapshotRecord(
                broker_account_id=account.id,
                import_batch_id=batch.id,
                as_of=cash.as_of,
                currency=cash.currency,
                amount=cash.amount,
                label=cash.label,
            )
        )
        snapshot_count += 1

    batch.status = "completed"
    batch.inserted_count = inserted
    batch.duplicate_count = duplicates
    batch.skipped_count = skipped
    batch.snapshot_count = snapshot_count
    await db.commit()

    return {
        "batch_id": str(batch.id),
        "broker": parsed.broker.value,
        "source_filename": parsed.source_filename,
        "inserted_count": inserted,
        "duplicate_count": duplicates,
        "skipped_count": skipped,
        "snapshot_count": snapshot_count,
        "overlaps_skipped": len(overlap_set),
        "warnings": warnings,
    }
