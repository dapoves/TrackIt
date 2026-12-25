"""Pure Decimal financial accounting engine for TrackIt.

Implements:
- FIFO lot-by-lot accounting (with tax-ready realized P&L per disposal)
- Weighted Average Cost side-by-side
- Multi-currency valuation separating asset return vs. FX effect
- Same-asset splits/reverse splits preserving exact cost basis
- Cross-ISIN reverse split carryover (e.g. corporate re-domiciliation/ISIN change)
- Zero-cost spin-offs / stock acquisitions
- Safe ignoring of internal custody MIGRATION pairs
- Dividend, interest, fee, and withholding tax rollups
- Diversification breakdowns (asset class, broker, currency, position)
- XIRR (Money-Weighted Return) and TWR (Time-Weighted Return)
"""

from __future__ import annotations

from collections import defaultdict, deque
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

ZERO = Decimal("0")
ONE = Decimal("1")
EPS = Decimal("0.00000001")


@dataclass(frozen=True)
class AssetRef:
    id: str
    isin: str | None
    ticker: str | None
    name: str
    asset_class: str
    currency: str


@dataclass(frozen=True)
class EngineTx:
    id: str
    broker: str
    executed_at: datetime
    tx_type: str
    asset_id: str | None
    asset_class: str
    quantity: Decimal
    unit_price: Decimal | None
    price_currency: str | None
    gross_amount: Decimal
    fee: Decimal
    tax_withheld: Decimal
    currency: str
    original_amount: Decimal | None = None
    original_currency: str | None = None
    fx_rate: Decimal | None = None
    is_banking_activity: bool = False
    raw_metadata: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class PricePoint:
    price: Decimal
    currency: str
    as_of: date
    source: str  # "market" | "broker_snapshot" | "last_tx"


@dataclass
class FifoLot:
    acquired_at: datetime
    broker: str
    quantity: Decimal
    cost_basis_base: Decimal
    cost_basis_native: Decimal
    native_currency: str


@dataclass
class RealizedSale:
    tx_id: str
    sold_at: datetime
    acquired_at: datetime
    broker: str
    asset_id: str
    asset_label: str
    asset_name: str
    isin: str | None
    ticker: str | None
    quantity: Decimal
    proceeds_base: Decimal
    cost_basis_base: Decimal
    fee_base: Decimal
    realized_pnl_base: Decimal
    currency: str


@dataclass
class CashflowPoint:
    when: date
    amount: Decimal  # negative = deposit (contribution), positive = withdrawal / terminal NAV


@dataclass
class PositionSummary:
    asset_id: str
    isin: str | None
    ticker: str | None
    name: str
    asset_class: str
    native_currency: str
    quantity: Decimal
    brokers: dict[str, Decimal]
    cost_basis_fifo_base: Decimal
    avg_cost_fifo_base: Decimal
    cost_basis_avg_base: Decimal
    avg_cost_avg_base: Decimal
    cost_basis_native: Decimal
    current_price_native: Decimal
    price_currency: str
    price_source: str
    price_as_of: date | None
    fx_to_base: Decimal
    market_value_base: Decimal
    unrealized_pnl_fifo_base: Decimal
    unrealized_pnl_avg_base: Decimal
    unrealized_pnl_pct: Decimal
    asset_return_base: Decimal
    fx_impact_base: Decimal
    realized_pnl_base: Decimal
    dividends_base: Decimal
    fees_base: Decimal
    weight_pct: Decimal = ZERO
    fx_missing: bool = False
    open_lots: list[FifoLot] = field(default_factory=list)


@dataclass
class EngineResult:
    base_currency: str
    as_of: date
    total_market_value: Decimal
    total_cost_basis_fifo: Decimal
    total_cost_basis_avg: Decimal
    total_unrealized_pnl_fifo: Decimal
    total_unrealized_pnl_avg: Decimal
    total_unrealized_pct: Decimal
    total_realized_pnl: Decimal
    total_asset_return: Decimal
    total_fx_impact: Decimal
    total_dividends: Decimal
    total_dividends_net: Decimal
    total_interest: Decimal
    total_fees: Decimal
    total_taxes: Decimal
    net_deposits: Decimal
    total_deposits: Decimal
    total_withdrawals: Decimal
    xirr_pct: Decimal | None
    positions: list[PositionSummary]
    closed_positions_pnl: list[dict[str, Any]]
    realized_sales: list[RealizedSale]
    income_by_month: list[dict[str, Any]]
    income_by_broker: dict[str, dict[str, Decimal]]
    diversification: dict[str, list[dict[str, Any]]]
    computed_holdings_by_asset: dict[str, Decimal]
    computed_holdings_by_broker_asset: dict[tuple[str, str], Decimal]
    unmatched_sells: list[dict[str, Any]] = field(default_factory=list)
    missing_fx_pairs: list[str] = field(default_factory=list)
    data_warnings: list[dict[str, Any]] = field(default_factory=list)


FxLookup = Callable[[str, str, date], Decimal]
PriceLookup = Callable[[AssetRef], PricePoint | None]


def _default_fx_lookup(from_ccy: str, to_ccy: str, _on_date: date) -> Decimal:
    return ONE if from_ccy == to_ccy else ONE


def _convert(
    amount: Decimal,
    from_ccy: str,
    to_ccy: str,
    on_date: date,
    fx_lookup: FxLookup,
) -> Decimal:
    if amount == ZERO or from_ccy.upper() == to_ccy.upper():
        return amount
    rate = fx_lookup(from_ccy.upper(), to_ccy.upper(), on_date)
    return amount * rate


def _normalize_split_groups(
    txs: list[EngineTx],
) -> tuple[list[tuple[str, list[EngineTx]]], list[dict[str, Any]]]:
    """Group SPLIT transactions cleanly per (broker, date, asset) or unambiguous cross-ISIN pair.

    Returns (groups_to_apply, ambiguous_warnings). Each group is (broker, txs).
    """
    by_broker_date: dict[tuple[str, str], list[EngineTx]] = defaultdict(list)
    for tx in txs:
        if tx.tx_type == "SPLIT" and tx.asset_id:
            key = (tx.broker, tx.executed_at.astimezone(UTC).date().isoformat())
            by_broker_date[key].append(tx)

    groups: list[tuple[str, list[EngineTx]]] = []
    warnings: list[dict[str, Any]] = []

    for (broker, dt_str), legs in by_broker_date.items():
        # 1. Extract unambiguous same-asset splits first
        by_asset: dict[str, list[EngineTx]] = defaultdict(list)
        for leg in legs:
            if leg.asset_id:
                by_asset[leg.asset_id].append(leg)

        unmatched: list[EngineTx] = []
        for _aid, a_legs in by_asset.items():
            has_neg = any(t.quantity < ZERO for t in a_legs)
            has_pos = any(t.quantity > ZERO for t in a_legs)
            if has_neg and has_pos:
                groups.append((broker, a_legs))
            else:
                unmatched.extend(a_legs)

        if not unmatched:
            continue

        # 2. Cross-ISIN pairing ONLY when there is a single close asset and a single open asset
        close_ids = {t.asset_id for t in unmatched if t.quantity < ZERO and t.asset_id}
        open_ids = {t.asset_id for t in unmatched if t.quantity > ZERO and t.asset_id}
        if len(close_ids) == 1 and len(open_ids) == 1:
            groups.append((broker, unmatched))
        else:
            warnings.append(
                {
                    "code": "SPLIT_AMBIGUOUS",
                    "severity": "warning",
                    "broker": broker,
                    "date": dt_str,
                    "message": (
                        f"Split ambiguo en {broker} el {dt_str} "
                        f"({len(unmatched)} movimientos sin emparejar); revisa manualmente."
                    ),
                }
            )
    return groups, warnings


def compute_xirr(cashflows: list[CashflowPoint]) -> Decimal | None:
    """Compute annualized Money-Weighted Return (XIRR) as a percentage Decimal.

    Returns None when cashflows do not contain both positive and negative values
    or when the holding period is shorter than 1 day.
    """
    if len(cashflows) < 2:
        return None
    has_pos = any(cf.amount > ZERO for cf in cashflows)
    has_neg = any(cf.amount < ZERO for cf in cashflows)
    if not (has_pos and has_neg):
        return None

    t0 = min(cf.when for cf in cashflows)
    max_days = max((cf.when - t0).days for cf in cashflows)
    if max_days < 1:
        return None

    # Use float strictly for numerical root finding (never for ledger accounting)
    pts = [((cf.when - t0).days / 365.25, float(cf.amount)) for cf in cashflows]

    def npv(rate: float) -> float:
        base = 1.0 + rate
        if base <= 1e-9:
            return float("inf")
        return sum(amt / (base**t) for t, amt in pts)

    def d_npv(rate: float) -> float:
        base = 1.0 + rate
        return sum(-t * amt / (base ** (t + 1.0)) for t, amt in pts)

    # Newton-Raphson first
    r = 0.1
    for _ in range(100):
        val = npv(r)
        if abs(val) < 1e-8:
            if -0.999 < r < 100:
                return Decimal(str(round(r * 100.0, 4)))
            return None
        deriv = d_npv(r)
        if abs(deriv) < 1e-12:
            break
        nxt = r - val / deriv
        if nxt <= -0.9999 or nxt > 1000:
            break
        r = nxt

    # Bisection fallback
    lo, hi = -0.99, 10.0
    f_lo, f_hi = npv(lo), npv(hi)
    if f_lo * f_hi > 0:
        # Expand upper bound once for very high annualized returns over short windows
        for bound in (50.0, 200.0, 1000.0):
            hi = bound
            f_hi = npv(hi)
            if f_lo * f_hi <= 0:
                break
        else:
            return None

    for _ in range(120):
        mid = (lo + hi) / 2.0
        f_mid = npv(mid)
        if abs(f_mid) < 1e-8 or abs(hi - lo) < 1e-9:
            return Decimal(str(round(mid * 100.0, 4)))
        if f_lo * f_mid < 0:
            hi, f_hi = mid, f_mid
        else:
            lo, f_lo = mid, f_mid

    return Decimal(str(round(((lo + hi) / 2.0) * 100.0, 4)))


def compute_twr(period_returns: list[Decimal]) -> Decimal:
    """Chain-link sub-period decimal returns (e.g. 0.02 = +2%) into cumulative TWR %."""
    growth = ONE
    for r in period_returns:
        growth *= ONE + r
    return (growth - ONE) * Decimal("100")


def _asset_display(asset: AssetRef) -> str:
    return asset.ticker or asset.isin or asset.name


def compute_portfolio_analytics(
    txs: list[EngineTx],
    assets: dict[str, AssetRef],
    *,
    base_currency: str = "EUR",
    fx_lookup: FxLookup = _default_fx_lookup,
    price_lookup: PriceLookup | None = None,
    include_banking: bool = False,
    as_of: date | None = None,
    missing_fx_pairs: set[str] | None = None,
) -> EngineResult:
    """Compute full FIFO, Average Cost, FX, Income, Diversification, and XIRR metrics."""
    base_ccy = base_currency.upper()
    today = as_of or datetime.now(UTC).date()
    ordered = sorted(txs, key=lambda t: (t.executed_at, t.tx_type, t.id))

    # Open FIFO lots per asset_id
    fifo_lots: dict[str, deque[FifoLot]] = defaultdict(deque)
    # Weighted Average Cost tracker per asset_id: [qty, cost_base, cost_native]
    avg_state: dict[str, list[Decimal]] = defaultdict(lambda: [ZERO, ZERO, ZERO])
    # Per-broker quantities per asset_id
    broker_qty: dict[str, dict[str, Decimal]] = defaultdict(lambda: defaultdict(lambda: ZERO))
    # Fallback latest trade price per asset_id
    last_tx_price: dict[str, PricePoint] = {}

    # Aggregators
    realized_sales: list[RealizedSale] = []
    realized_by_asset: dict[str, Decimal] = defaultdict(lambda: ZERO)
    dividends_by_asset: dict[str, Decimal] = defaultdict(lambda: ZERO)
    fees_by_asset: dict[str, Decimal] = defaultdict(lambda: ZERO)

    total_dividends = ZERO
    total_dividend_taxes = ZERO
    total_interest = ZERO
    total_fees = ZERO
    total_taxes = ZERO
    total_deposits = ZERO
    total_withdrawals = ZERO
    unmatched_sells: list[dict[str, Any]] = []
    data_warnings: list[dict[str, Any]] = []

    income_month: dict[str, dict[str, Decimal]] = defaultdict(
        lambda: {"dividends": ZERO, "interest": ZERO, "fees": ZERO, "taxes": ZERO}
    )
    income_broker: dict[str, dict[str, Decimal]] = defaultdict(
        lambda: {"dividends": ZERO, "interest": ZERO, "fees": ZERO, "taxes": ZERO}
    )
    xirr_cashflows: list[CashflowPoint] = []

    # Pre-group splits cleanly without mixing unrelated assets on the same (broker, date)
    split_groups_list, split_warnings = _normalize_split_groups(ordered)
    data_warnings.extend(split_warnings)
    split_group_by_tx: dict[str, tuple[str, list[EngineTx]]] = {}
    for g_broker, g_txs in split_groups_list:
        for g_tx in g_txs:
            split_group_by_tx[g_tx.id] = (g_broker, g_txs)
    handled_split_ids: set[str] = set()

    for tx in ordered:
        tx_date = tx.executed_at.astimezone(UTC).date()
        month_key = tx_date.strftime("%Y-%m")

        # Always convert fee and tax into base currency (unless banking excluded)
        if tx.is_banking_activity and not include_banking:
            continue

        fee_base = _convert(abs(tx.fee), tx.currency, base_ccy, tx_date, fx_lookup)
        tax_base = _convert(abs(tx.tax_withheld), tx.currency, base_ccy, tx_date, fx_lookup)
        gross_base = _convert(abs(tx.gross_amount), tx.currency, base_ccy, tx_date, fx_lookup)

        if fee_base > ZERO:
            total_fees += fee_base
            income_month[month_key]["fees"] += fee_base
            income_broker[tx.broker]["fees"] += fee_base
            if tx.asset_id:
                fees_by_asset[tx.asset_id] += fee_base
        if tax_base > ZERO:
            total_taxes += tax_base
            income_month[month_key]["taxes"] += tax_base
            income_broker[tx.broker]["taxes"] += tax_base
            if tx.tx_type == "DIVIDEND":
                total_dividend_taxes += tax_base

        # Standalone FEE / TAX rows (e.g. IBKR independent fee/withholding entries)
        if tx.tx_type == "FEE":
            if gross_base > ZERO:
                total_fees += gross_base
                income_month[month_key]["fees"] += gross_base
                income_broker[tx.broker]["fees"] += gross_base
                if tx.asset_id:
                    fees_by_asset[tx.asset_id] += gross_base
            continue

        if tx.tx_type == "TAX":
            if gross_base > ZERO:
                total_taxes += gross_base
                income_month[month_key]["taxes"] += gross_base
                income_broker[tx.broker]["taxes"] += gross_base
            continue

        # Internal custody migrations (Trade Republic) keep lots/cost basis intact
        if tx.tx_type in ("TRANSFER_IN", "TRANSFER_OUT"):
            if tx.raw_metadata.get("subtype") == "MIGRATION":
                continue
            # Generic external transfer
            if tx.asset_id and tx.quantity > ZERO:
                if tx.tx_type == "TRANSFER_IN":
                    val_native = (
                        tx.quantity * tx.unit_price
                        if tx.unit_price is not None
                        else abs(tx.gross_amount)
                    )
                    cost_base = _convert(val_native, tx.currency, base_ccy, tx_date, fx_lookup)
                    fifo_lots[tx.asset_id].append(
                        FifoLot(
                            tx.executed_at,
                            tx.broker,
                            tx.quantity,
                            cost_base,
                            val_native,
                            tx.currency,
                        )
                    )
                    avg_state[tx.asset_id][0] += tx.quantity
                    avg_state[tx.asset_id][1] += cost_base
                    avg_state[tx.asset_id][2] += val_native
                    broker_qty[tx.asset_id][tx.broker] += tx.quantity
                else:
                    # TRANSFER_OUT consumes FIFO lots (preferring same broker) without taxable sale
                    qty_out = abs(tx.quantity)
                    broker_qty[tx.asset_id][tx.broker] -= qty_out
                    a_qty, a_cost_b, a_cost_n = avg_state[tx.asset_id]
                    if a_qty > ZERO:
                        ratio = min(ONE, qty_out / a_qty)
                        avg_state[tx.asset_id][0] = max(ZERO, a_qty - qty_out)
                        avg_state[tx.asset_id][1] = max(ZERO, a_cost_b * (ONE - ratio))
                        avg_state[tx.asset_id][2] = max(ZERO, a_cost_n * (ONE - ratio))
                    remaining = qty_out
                    lots = fifo_lots[tx.asset_id]
                    new_lots: deque[FifoLot] = deque()
                    # Pass 1: prefer lots held in the departing broker
                    for lot in lots:
                        if remaining > EPS and lot.broker == tx.broker:
                            take = min(remaining, lot.quantity)
                            take_ratio = take / lot.quantity
                            lot.quantity -= take
                            lot.cost_basis_base -= lot.cost_basis_base * take_ratio
                            lot.cost_basis_native -= lot.cost_basis_native * take_ratio
                            remaining -= take
                        if lot.quantity > EPS:
                            new_lots.append(lot)
                    # Pass 2: if still remaining, consume oldest remaining lots
                    if remaining > EPS:
                        final_lots: deque[FifoLot] = deque()
                        for lot in new_lots:
                            if remaining > EPS:
                                take = min(remaining, lot.quantity)
                                take_ratio = take / lot.quantity
                                lot.quantity -= take
                                lot.cost_basis_base -= lot.cost_basis_base * take_ratio
                                lot.cost_basis_native -= lot.cost_basis_native * take_ratio
                                remaining -= take
                            if lot.quantity > EPS:
                                final_lots.append(lot)
                        new_lots = final_lots
                    fifo_lots[tx.asset_id] = new_lots
                    if remaining > EPS:
                        asset_ref = assets.get(tx.asset_id)
                        label = _asset_display(asset_ref) if asset_ref else tx.asset_id
                        data_warnings.append(
                            {
                                "code": "UNMATCHED_TRANSFER",
                                "severity": "warning",
                                "broker": tx.broker,
                                "asset": label,
                                "date": tx_date.isoformat(),
                                "missing_qty": str(remaining.normalize()),
                                "message": (
                                    f"Transferencia saliente sin lotes suficientes en {label} "
                                    f"({tx.broker}, {tx_date.isoformat()}): faltan "
                                    f"{remaining.normalize()} uds."
                                ),
                            }
                        )
            continue

        if tx.tx_type == "DEPOSIT":
            total_deposits += gross_base
            continue

        if tx.tx_type == "WITHDRAWAL":
            total_withdrawals += gross_base
            continue

        if tx.tx_type == "INTEREST":
            total_interest += gross_base
            income_month[month_key]["interest"] += gross_base
            income_broker[tx.broker]["interest"] += gross_base
            continue

        if tx.tx_type == "DIVIDEND":
            total_dividends += gross_base
            income_month[month_key]["dividends"] += gross_base
            income_broker[tx.broker]["dividends"] += gross_base
            xirr_cashflows.append(CashflowPoint(tx_date, gross_base))
            if tx.asset_id:
                dividends_by_asset[tx.asset_id] += gross_base
            continue

        if tx.tx_type == "FX_CONVERSION":
            continue

        if tx.tx_type == "SPLIT":
            if tx.id in handled_split_ids:
                continue
            pair_entry = split_group_by_tx.get(tx.id)
            if pair_entry is None:
                continue
            g_broker, group = pair_entry
            for g in group:
                handled_split_ids.add(g.id)
            _apply_split_group(group, g_broker, fifo_lots, avg_state, broker_qty)
            continue

        if tx.tx_type == "CORPORATE_ACTION":
            if tx.asset_id and tx.quantity > ZERO:
                # Zero-cost spin-off or stock acquisition lot
                asset_ref = assets.get(tx.asset_id)
                native_ccy = asset_ref.currency if asset_ref else tx.currency
                fifo_lots[tx.asset_id].append(
                    FifoLot(tx.executed_at, tx.broker, tx.quantity, ZERO, ZERO, native_ccy)
                )
                avg_state[tx.asset_id][0] += tx.quantity
                broker_qty[tx.asset_id][tx.broker] += tx.quantity
            continue

        if not tx.asset_id:
            continue

        asset = assets.get(tx.asset_id)
        if asset is None or asset.asset_class == "CASH":
            continue

        # Track latest trade price as fallback valuation source
        if tx.unit_price is not None and tx.unit_price > ZERO:
            p_ccy = tx.price_currency or asset.currency or tx.currency
            last_tx_price[tx.asset_id] = PricePoint(
                price=tx.unit_price, currency=p_ccy, as_of=tx_date, source="last_tx"
            )

        # Trading 212 Gross Total already embeds same-currency Currency conversion fee;
        # avoid double-adding it to acquisition cost / subtracting it from sale proceeds.
        unembedded_fee_base = fee_base
        if tx.broker == "trading212":
            fb = tx.raw_metadata.get("fee_breakdown") or {}
            fx_fee_entry = fb.get("Currency conversion fee") if isinstance(fb, dict) else None
            if (
                isinstance(fx_fee_entry, dict)
                and str(fx_fee_entry.get("currency") or "").upper() == tx.currency.upper()
            ):
                try:
                    emb_amt = abs(Decimal(str(fx_fee_entry.get("amount") or "0")))
                    emb_base = _convert(emb_amt, tx.currency, base_ccy, tx_date, fx_lookup)
                    unembedded_fee_base = max(ZERO, fee_base - emb_base)
                except Exception:
                    pass

        if tx.tx_type in ("BUY", "STAKING_REWARD"):
            qty = abs(tx.quantity)
            if qty <= ZERO:
                continue
            if tx.tx_type == "STAKING_REWARD":
                cost_base = ZERO
                cost_native = ZERO
            else:
                # Total acquisition cost includes non-embedded buy fees (standard FIFO tax basis)
                cost_base = gross_base + unembedded_fee_base
                xirr_cashflows.append(CashflowPoint(tx_date, -cost_base))
                if tx.original_amount is not None and tx.original_currency == asset.currency:
                    fee_native = _convert(
                        unembedded_fee_base, base_ccy, asset.currency, tx_date, fx_lookup
                    )
                    cost_native = abs(tx.original_amount) + fee_native
                elif tx.unit_price is not None and tx.price_currency == asset.currency:
                    fee_native = _convert(
                        unembedded_fee_base, base_ccy, asset.currency, tx_date, fx_lookup
                    )
                    cost_native = qty * tx.unit_price + fee_native
                else:
                    cost_native = _convert(cost_base, base_ccy, asset.currency, tx_date, fx_lookup)

            fifo_lots[tx.asset_id].append(
                FifoLot(
                    acquired_at=tx.executed_at,
                    broker=tx.broker,
                    quantity=qty,
                    cost_basis_base=cost_base,
                    cost_basis_native=cost_native,
                    native_currency=asset.currency,
                )
            )
            avg_state[tx.asset_id][0] += qty
            avg_state[tx.asset_id][1] += cost_base
            avg_state[tx.asset_id][2] += cost_native
            broker_qty[tx.asset_id][tx.broker] += qty

        elif tx.tx_type == "SELL":
            qty_to_sell = abs(tx.quantity)
            if qty_to_sell <= ZERO:
                continue
            net_proceeds_base = gross_base - unembedded_fee_base
            xirr_cashflows.append(CashflowPoint(tx_date, net_proceeds_base))
            proceeds_per_share = net_proceeds_base / qty_to_sell
            fee_per_share = fee_base / qty_to_sell

            # Average cost relief
            a_qty, a_cost_b, a_cost_n = avg_state[tx.asset_id]
            if a_qty > ZERO:
                ratio = min(ONE, qty_to_sell / a_qty)
                avg_state[tx.asset_id][0] = max(ZERO, a_qty - qty_to_sell)
                avg_state[tx.asset_id][1] = max(ZERO, a_cost_b * (ONE - ratio))
                avg_state[tx.asset_id][2] = max(ZERO, a_cost_n * (ONE - ratio))

            broker_qty[tx.asset_id][tx.broker] -= qty_to_sell

            # FIFO lot consumption
            remaining = qty_to_sell
            lots = fifo_lots[tx.asset_id]
            while remaining > EPS and lots:
                lot = lots[0]
                take = min(remaining, lot.quantity)
                take_ratio = take / lot.quantity
                lot_cost_base = lot.cost_basis_base * take_ratio
                lot_cost_native = lot.cost_basis_native * take_ratio

                lot_proceeds = take * proceeds_per_share
                lot_fee = take * fee_per_share
                pnl = lot_proceeds - lot_cost_base

                realized_sales.append(
                    RealizedSale(
                        tx_id=tx.id,
                        sold_at=tx.executed_at,
                        acquired_at=lot.acquired_at,
                        broker=tx.broker,
                        asset_id=tx.asset_id,
                        asset_label=_asset_display(asset),
                        asset_name=asset.name,
                        isin=asset.isin,
                        ticker=asset.ticker,
                        quantity=take,
                        proceeds_base=lot_proceeds,
                        cost_basis_base=lot_cost_base,
                        fee_base=lot_fee,
                        realized_pnl_base=pnl,
                        currency=base_ccy,
                    )
                )
                realized_by_asset[tx.asset_id] += pnl

                lot.quantity -= take
                lot.cost_basis_base -= lot_cost_base
                lot.cost_basis_native -= lot_cost_native
                remaining -= take
                if lot.quantity <= EPS:
                    lots.popleft()

            if remaining > EPS:
                missing_proceeds = remaining * proceeds_per_share
                unmatched_sells.append(
                    {
                        "tx_id": tx.id,
                        "sold_at": tx.executed_at.isoformat(),
                        "broker": tx.broker,
                        "asset_id": tx.asset_id,
                        "asset": _asset_display(asset),
                        "asset_name": asset.name,
                        "missing_qty": str(remaining.normalize()),
                        "missing_proceeds_base": str(missing_proceeds.quantize(Decimal("0.01"))),
                    }
                )
                data_warnings.append(
                    {
                        "code": "UNMATCHED_SELL",
                        "severity": "warning",
                        "broker": tx.broker,
                        "asset": _asset_display(asset),
                        "date": tx_date.isoformat(),
                        "missing_qty": str(remaining.normalize()),
                        "missing_proceeds_base": str(missing_proceeds.quantize(Decimal("0.01"))),
                        "message": (
                            f"Venta incompleta en {_asset_display(asset)} ({tx.broker}, "
                            f"{tx_date.isoformat()}): faltan lotes de compra para "
                            f"{remaining.normalize()} uds "
                            f"({missing_proceeds.quantize(Decimal('0.01'))} {base_ccy} "
                            "sin coste base)."
                        ),
                    }
                )

    # Build open positions & valuation
    positions: list[PositionSummary] = []
    closed_positions_pnl: list[dict[str, Any]] = []
    computed_holdings_by_asset: dict[str, Decimal] = {}
    computed_holdings_by_broker_asset: dict[tuple[str, str], Decimal] = {}

    total_mv = ZERO
    total_cost_fifo = ZERO
    total_cost_avg = ZERO
    total_asset_ret = ZERO
    total_fx_imp = ZERO

    for asset_id, lots in fifo_lots.items():
        asset = assets.get(asset_id)
        if asset is None:
            continue
        open_qty = sum((lot.quantity for lot in lots), ZERO)
        if open_qty <= EPS:
            if realized_by_asset[asset_id] != ZERO or dividends_by_asset[asset_id] != ZERO:
                closed_positions_pnl.append(
                    {
                        "asset_id": asset_id,
                        "ticker": asset.ticker,
                        "isin": asset.isin,
                        "name": asset.name,
                        "asset_class": asset.asset_class,
                        "realized_pnl_base": str(
                            realized_by_asset[asset_id].quantize(Decimal("0.01"))
                        ),
                        "dividends_base": str(
                            dividends_by_asset[asset_id].quantize(Decimal("0.01"))
                        ),
                        "fees_base": str(fees_by_asset[asset_id].quantize(Decimal("0.01"))),
                    }
                )
            continue

        computed_holdings_by_asset[asset_id] = open_qty
        clean_brokers: dict[str, Decimal] = {}
        for brk, bq in broker_qty[asset_id].items():
            if abs(bq) > EPS:
                clean_brokers[brk] = bq
                computed_holdings_by_broker_asset[(brk, asset_id)] = bq

        cost_fifo_base = sum((lot.cost_basis_base for lot in lots), ZERO)
        cost_native = sum((lot.cost_basis_native for lot in lots), ZERO)
        a_qty, a_cost_b, _ = avg_state[asset_id]
        cost_avg_base = a_cost_b if a_qty > EPS else cost_fifo_base

        # Determine valuation price: market cache -> broker snapshot -> last trade -> avg cost
        price_pt = price_lookup(asset) if price_lookup else None
        if price_pt is None:
            price_pt = last_tx_price.get(asset_id)
        if price_pt is None:
            unit_cost = cost_native / open_qty if cost_native > ZERO else ZERO
            price_pt = PricePoint(
                price=unit_cost, currency=asset.currency, as_of=today, source="cost_basis"
            )

        fx_rate = fx_lookup(price_pt.currency.upper(), base_ccy, today)
        pos_fx_pair = f"{price_pt.currency.upper()}/{base_ccy}"
        pos_fx_missing = bool(
            missing_fx_pairs is not None
            and price_pt.currency.upper() != base_ccy
            and pos_fx_pair in missing_fx_pairs
        )
        mv_native = open_qty * price_pt.price
        mv_base = mv_native * fx_rate

        # Separate Asset Return vs. FX Impact when price currency matches native cost currency
        if price_pt.currency.upper() == asset.currency.upper() and cost_native > ZERO:
            asset_ret_native = mv_native - cost_native
            asset_ret_base = asset_ret_native * fx_rate
            unreal_fifo_base = mv_base - cost_fifo_base
            fx_impact_base = unreal_fifo_base - asset_ret_base
        else:
            unreal_fifo_base = mv_base - cost_fifo_base
            asset_ret_base = unreal_fifo_base
            fx_impact_base = ZERO

        unreal_avg_base = mv_base - cost_avg_base
        unreal_pct = (
            (unreal_fifo_base / cost_fifo_base * Decimal("100"))
            if cost_fifo_base > ZERO
            else ZERO
        )

        total_mv += mv_base
        total_cost_fifo += cost_fifo_base
        total_cost_avg += cost_avg_base
        total_asset_ret += asset_ret_base
        total_fx_imp += fx_impact_base

        positions.append(
            PositionSummary(
                asset_id=asset_id,
                isin=asset.isin,
                ticker=asset.ticker,
                name=asset.name,
                asset_class=asset.asset_class,
                native_currency=asset.currency,
                quantity=open_qty,
                brokers=clean_brokers,
                cost_basis_fifo_base=cost_fifo_base,
                avg_cost_fifo_base=cost_fifo_base / open_qty,
                cost_basis_avg_base=cost_avg_base,
                avg_cost_avg_base=cost_avg_base / open_qty,
                cost_basis_native=cost_native,
                current_price_native=price_pt.price,
                price_currency=price_pt.currency,
                price_source=price_pt.source,
                price_as_of=price_pt.as_of,
                fx_to_base=fx_rate,
                market_value_base=mv_base,
                unrealized_pnl_fifo_base=unreal_fifo_base,
                unrealized_pnl_avg_base=unreal_avg_base,
                unrealized_pnl_pct=unreal_pct,
                asset_return_base=asset_ret_base,
                fx_impact_base=fx_impact_base,
                realized_pnl_base=realized_by_asset[asset_id],
                dividends_base=dividends_by_asset[asset_id],
                fees_base=fees_by_asset[asset_id],
                fx_missing=pos_fx_missing,
                open_lots=list(lots),
            )
        )

    # Compute exact weights & diversification breakdowns
    positions.sort(key=lambda p: p.market_value_base, reverse=True)
    by_class: dict[str, Decimal] = defaultdict(lambda: ZERO)
    by_currency: dict[str, Decimal] = defaultdict(lambda: ZERO)
    by_broker: dict[str, Decimal] = defaultdict(lambda: ZERO)

    for p in positions:
        p.weight_pct = (
            (p.market_value_base / total_mv * Decimal("100")) if total_mv > ZERO else ZERO
        )
        by_class[p.asset_class] += p.market_value_base
        by_currency[p.price_currency] += p.market_value_base
        for brk, bq in p.brokers.items():
            share_ratio = bq / p.quantity if p.quantity > ZERO else ZERO
            by_broker[brk] += p.market_value_base * max(ZERO, share_ratio)

    def _to_breakdown(mapping: dict[str, Decimal]) -> list[dict[str, Any]]:
        items = sorted(mapping.items(), key=lambda kv: kv[1], reverse=True)
        return [
            {
                "key": k,
                "value": str(v.quantize(Decimal("0.01"))),
                "weight_pct": str(
                    (v / total_mv * Decimal("100")).quantize(Decimal("0.01"))
                    if total_mv > ZERO
                    else ZERO
                ),
            }
            for k, v in items
            if v > ZERO
        ]

    # Terminal NAV cashflow for XIRR
    total_realized = sum((s.realized_pnl_base for s in realized_sales), ZERO)
    if total_mv > ZERO:
        xirr_cashflows.append(CashflowPoint(today, total_mv))
    xirr_pct = compute_xirr(xirr_cashflows)

    total_unreal_fifo = total_mv - total_cost_fifo
    total_unreal_avg = total_mv - total_cost_avg
    total_unreal_pct = (
        (total_unreal_fifo / total_cost_fifo * Decimal("100"))
        if total_cost_fifo > ZERO
        else ZERO
    )

    income_by_month = [
        {
            "month": m,
            "dividends": str(vals["dividends"].quantize(Decimal("0.01"))),
            "interest": str(vals["interest"].quantize(Decimal("0.01"))),
            "fees": str(vals["fees"].quantize(Decimal("0.01"))),
            "taxes": str(vals["taxes"].quantize(Decimal("0.01"))),
        }
        for m, vals in sorted(income_month.items())
    ]

    diversification = {
        "by_asset_class": _to_breakdown(by_class),
        "by_broker": _to_breakdown(by_broker),
        "by_currency": _to_breakdown(by_currency),
        "by_holding": [
            {
                "key": p.ticker or p.isin or p.name,
                "name": p.name,
                "value": str(p.market_value_base.quantize(Decimal("0.01"))),
                "weight_pct": str(p.weight_pct.quantize(Decimal("0.01"))),
            }
            for p in positions[:15]
        ],
    }

    sorted_missing_fx = sorted(missing_fx_pairs) if missing_fx_pairs else []
    for pair in sorted_missing_fx:
        data_warnings.append(
            {
                "code": "MISSING_FX_RATE",
                "severity": "warning",
                "pair": pair,
                "message": (
                    f"Falta tipo de cambio para {pair}; se usó 1.0 provisionalmente. "
                    "Sincroniza divisas desde Ajustes."
                ),
            }
        )

    return EngineResult(
        base_currency=base_ccy,
        as_of=today,
        total_market_value=total_mv,
        total_cost_basis_fifo=total_cost_fifo,
        total_cost_basis_avg=total_cost_avg,
        total_unrealized_pnl_fifo=total_unreal_fifo,
        total_unrealized_pnl_avg=total_unreal_avg,
        total_unrealized_pct=total_unreal_pct,
        total_realized_pnl=total_realized,
        total_asset_return=total_asset_ret,
        total_fx_impact=total_fx_imp,
        total_dividends=total_dividends,
        total_dividends_net=max(ZERO, total_dividends - total_dividend_taxes),
        total_interest=total_interest,
        total_fees=total_fees,
        total_taxes=total_taxes,
        net_deposits=total_deposits - total_withdrawals,
        total_deposits=total_deposits,
        total_withdrawals=total_withdrawals,
        xirr_pct=xirr_pct,
        positions=positions,
        closed_positions_pnl=sorted(
            closed_positions_pnl,
            key=lambda x: Decimal(x["realized_pnl_base"]),
            reverse=True,
        ),
        realized_sales=sorted(realized_sales, key=lambda s: s.sold_at, reverse=True),
        income_by_month=income_by_month,
        income_by_broker={k: dict(v) for k, v in income_broker.items()},
        diversification=diversification,
        computed_holdings_by_asset=computed_holdings_by_asset,
        computed_holdings_by_broker_asset=computed_holdings_by_broker_asset,
        unmatched_sells=unmatched_sells,
        missing_fx_pairs=sorted_missing_fx,
        data_warnings=data_warnings,
    )


def _apply_split_group(
    group: list[EngineTx],
    target_broker: str,
    fifo_lots: dict[str, deque[FifoLot]],
    avg_state: dict[str, list[Decimal]],
    broker_qty: dict[str, dict[str, Decimal]],
) -> None:
    """Apply same-asset splits or cross-ISIN reverse splits scoped strictly to target_broker."""
    closes = [t for t in group if t.quantity < ZERO and t.asset_id]
    opens = [t for t in group if t.quantity > ZERO and t.asset_id]
    if not closes or not opens:
        return

    old_asset_id = closes[0].asset_id
    new_asset_id = opens[0].asset_id
    if not old_asset_id or not new_asset_id:
        return

    old_abs_qty = sum((abs(c.quantity) for c in closes), ZERO)
    new_abs_qty = sum((abs(o.quantity) for o in opens), ZERO)
    if old_abs_qty <= ZERO or new_abs_qty <= ZERO:
        return

    ratio = new_abs_qty / old_abs_qty

    if old_asset_id == new_asset_id:
        # Scale ONLY lots and holdings belonging to target_broker (never touch other brokers!)
        delta_qty = ZERO
        for lot in fifo_lots[old_asset_id]:
            if lot.broker == target_broker:
                old_q = lot.quantity
                lot.quantity *= ratio
                delta_qty += lot.quantity - old_q
        avg_state[old_asset_id][0] = max(ZERO, avg_state[old_asset_id][0] + delta_qty)
        if target_broker in broker_qty[old_asset_id]:
            broker_qty[old_asset_id][target_broker] *= ratio
    else:
        # Cross-ISIN reverse split carryover scoped strictly to target_broker
        kept_old: deque[FifoLot] = deque()
        moved_old_qty = ZERO
        moved_cb = ZERO
        moved_cn = ZERO
        while fifo_lots[old_asset_id]:
            lot = fifo_lots[old_asset_id].popleft()
            if lot.broker == target_broker:
                moved_old_qty += lot.quantity
                moved_cb += lot.cost_basis_base
                moved_cn += lot.cost_basis_native
                lot.quantity *= ratio
                fifo_lots[new_asset_id].append(lot)
            else:
                kept_old.append(lot)
        fifo_lots[old_asset_id] = kept_old

        avg_state[old_asset_id][0] = max(ZERO, avg_state[old_asset_id][0] - moved_old_qty)
        avg_state[old_asset_id][1] = max(ZERO, avg_state[old_asset_id][1] - moved_cb)
        avg_state[old_asset_id][2] = max(ZERO, avg_state[old_asset_id][2] - moved_cn)
        avg_state[new_asset_id][0] += moved_old_qty * ratio
        avg_state[new_asset_id][1] += moved_cb
        avg_state[new_asset_id][2] += moved_cn

        if target_broker in broker_qty[old_asset_id]:
            moved_bq = broker_qty[old_asset_id][target_broker]
            broker_qty[new_asset_id][target_broker] += moved_bq * ratio
            broker_qty[old_asset_id][target_broker] = ZERO
