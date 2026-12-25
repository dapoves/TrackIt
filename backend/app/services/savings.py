"""Savings & expense categorization service for non-investor / personal finance views.

Uses Trade Republic MCC codes, Revolut categories, merchant keyword heuristics,
and user-persisted merchant_category_rules overrides stored in PostgreSQL.
"""

from __future__ import annotations

import re
import uuid
from collections import defaultdict
from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import owner_filter
from app.models.portfolio import BrokerAccount, Portfolio
from app.models.preferences import MerchantCategoryRule
from app.models.transaction import Transaction

SAVINGS_CATEGORIES: list[str] = [
    "Supermercado",
    "Restauración",
    "Suscripciones",
    "Viajes",
    "Transporte",
    "Compras",
    "Salud",
    "Ocio",
    "Vivienda y Suministros",
    "Transferencias",
    "Otros",
]

# Standard ISO 18245 MCC groups for Trade Republic card spending
MCC_CATEGORY_MAP: dict[str, str] = {
    "5411": "Supermercado",
    "5422": "Supermercado",
    "5441": "Supermercado",
    "5451": "Supermercado",
    "5462": "Supermercado",
    "5499": "Supermercado",
    "5811": "Restauración",
    "5812": "Restauración",
    "5813": "Restauración",
    "5814": "Restauración",
    "4111": "Transporte",
    "4112": "Transporte",
    "4121": "Transporte",
    "4131": "Transporte",
    "5541": "Transporte",
    "5542": "Transporte",
    "7523": "Transporte",
    "4511": "Viajes",
    "4722": "Viajes",
    "7011": "Viajes",
    "3000": "Viajes",
    "5912": "Salud",
    "8011": "Salud",
    "8021": "Salud",
    "8049": "Salud",
    "8099": "Salud",
    "5311": "Compras",
    "5611": "Compras",
    "5621": "Compras",
    "5651": "Compras",
    "5661": "Compras",
    "5691": "Compras",
    "5732": "Compras",
    "5942": "Compras",
    "5999": "Compras",
    "4812": "Suscripciones",
    "4814": "Suscripciones",
    "4816": "Suscripciones",
    "4899": "Suscripciones",
    "5815": "Suscripciones",
    "5816": "Suscripciones",
    "5817": "Suscripciones",
    "5818": "Suscripciones",
    "7832": "Ocio",
    "7922": "Ocio",
    "7941": "Ocio",
    "7991": "Ocio",
    "7997": "Ocio",
    "7999": "Ocio",
    "4900": "Vivienda y Suministros",
}

KEYWORD_RULES: list[tuple[tuple[str, ...], str]] = [
    (
        (
            "mercadona", "aldi", "lidl", "carrefour", "consum",
            "dia ", "charter", "eroski", "alcampo",
        ),
        "Supermercado",
    ),
    (
        ("claude", "anthropic", "openai", "spotify", "netflix", "disney", "youtube", "icloud",
         "google one", "prime", "hbo", "dazn", "chatgpt", "notion", "github", "digivibes"),
        "Suscripciones",
    ),
    (
        ("wizz air", "ryanair", "vueling", "iberia", "booking", "airbnb", "hotel", "renfe", "ouigo",
         "iryo", "easyjet"),
        "Viajes",
    ),
    (
        ("uber", "cabify", "bolt", "repsol", "cepsa", "galp", "shell", "metro", "emt", "parking"),
        "Transporte",
    ),
    (
        (
            "bar ", "restaurante", "cafe", "cafeter", "burger", "mcdonald",
            "kfc", "domino", "telepizza", "glovo", "just eat", "atico",
            "pizza", "sushi", "cervecer", "taberna", "pub ",
        ),
        "Restauración",
    ),
    (
        ("alibaba", "aliexpress", "amazon", "zara", "bershka", "pull", "decathlon", "ikea",
         "mediamarkt", "pccomponentes", "shein", "temu", "el corte ingles"),
        "Compras",
    ),
    (("farmacia", "clinica", "hospital", "optica", "dentista", "fisio"), "Salud"),
    (("bizum", "transfer", "outgoing transfer", "incoming transfer", "to ibkr", "top up",
      "recarga"), "Transferencias"),
]


def _normalize_merchant_key(raw: str) -> str:
    cleaned = re.sub(r"\s+", " ", raw.strip().lower())
    return cleaned[:160]


def _extract_merchant(tx: Transaction) -> str:
    meta = tx.raw_metadata or {}
    notes = (tx.notes or "").strip()
    if notes and notes.lower() not in ("tr card transaction", "card transaction"):
        # Clean verbose transfer prefixes cleanly for display
        return notes[:120]
    if meta.get("mcc_code"):
        return f"Comercio ({meta['mcc_code']})"
    return tx.tx_type.capitalize()


def _infer_category(tx: Transaction, custom_rules: dict[str, str]) -> str:
    merchant = _extract_merchant(tx)
    key = _normalize_merchant_key(merchant)
    if key in custom_rules:
        return custom_rules[key]

    meta = tx.raw_metadata or {}
    notes_low = f"{merchant} {tx.notes or ''}".lower()

    # Check explicit keyword heuristics first (more accurate than generic Revolut "Comercio")
    for keywords, cat in KEYWORD_RULES:
        if any(kw in notes_low for kw in keywords):
            return cat

    mcc = str(meta.get("mcc_code") or "").strip()
    if mcc and mcc in MCC_CATEGORY_MAP:
        return MCC_CATEGORY_MAP[mcc]

    rev_cat = str(meta.get("revolut_category") or "").lower()
    if "recargar" in rev_cat:
        return "Transferencias"

    tr_type = str(meta.get("tr_type") or "").upper()
    if tr_type in ("TRANSFER_INSTANT_INBOUND", "TRANSFER_INSTANT_OUTBOUND", "TRANSFER_INBOUND"):
        return "Transferencias"
    if tr_type == "CARD_TRANSACTION_REFUND":
        return "Compras"

    return "Otros"


async def load_merchant_rules(
    db: AsyncSession, owner_id: uuid.UUID | None = None
) -> dict[str, str]:
    rows = (
        await db.execute(
            select(MerchantCategoryRule).where(
                owner_filter(MerchantCategoryRule.owner_id, owner_id)
            )
        )
    ).scalars().all()
    return {r.merchant_key: r.category for r in rows}


async def upsert_merchant_rule(
    db: AsyncSession,
    merchant: str,
    category: str,
    owner_id: uuid.UUID | None = None,
) -> dict[str, str]:
    key = _normalize_merchant_key(merchant)
    stmt = pg_insert(MerchantCategoryRule).values(
        owner_id=owner_id,
        merchant_key=key,
        display_name=merchant.strip()[:180],
        category=category.strip()[:64],
    )
    stmt = stmt.on_conflict_do_update(
        constraint="uq_merchant_category_rules_owner_key",
        set_={"category": stmt.excluded.category, "display_name": stmt.excluded.display_name},
    )
    await db.execute(stmt)
    await db.commit()
    return {"merchant_key": key, "display_name": merchant.strip(), "category": category.strip()}


def _is_cashflow_relevant(tx: Transaction, broker: str) -> bool:
    """Include everyday banking movements plus interest/saveback/gifts on bank-enabled brokers.

    Excludes pure securities BUY/SELL/FX rows and excludes internal Revolut->IBKR transfers
    so personal savings & spending aren't distorted by investing activity.
    """
    if tx.tx_type not in ("DEPOSIT", "WITHDRAWAL", "INTEREST", "DIVIDEND"):
        return False
    meta = tx.raw_metadata or {}
    if meta.get("is_broker_transfer"):
        return False
    # Exclude pure investment brokers without retail bank accounts (T212, IBKR, Revolut X)
    return broker not in ("trading212", "interactive_brokers", "revolut_x")


def _is_internal_transfer(tx: Transaction) -> bool:
    meta = tx.raw_metadata or {}
    notes_low = (tx.notes or "").lower()
    if meta.get("is_broker_transfer"):
        return True
    return any(
        k in notes_low for k in ("to ibkr", "google pay top up", "recarga de google pay")
    )


_MONTH_KEY_RE = re.compile(r"^\d{4}-\d{2}$")


async def build_savings_summary(
    db: AsyncSession,
    *,
    month: str | None = None,
    include_transfers: bool = False,
    owner_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    rules = await load_merchant_rules(db, owner_id=owner_id)
    rows = (
        await db.execute(
            select(Transaction, BrokerAccount.broker)
            .join(BrokerAccount, BrokerAccount.id == Transaction.broker_account_id)
            .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
            .where(owner_filter(Portfolio.owner_id, owner_id))
            .order_by(Transaction.executed_at.desc())
        )
    ).all()

    monthly_series: dict[str, dict[str, Decimal]] = defaultdict(
        lambda: {"income": Decimal("0"), "expenses": Decimal("0")}
    )
    available_months: set[str] = set()
    relevant_rows: list[tuple[Transaction, str, str, str]] = []

    for tx, broker in rows:
        if not _is_cashflow_relevant(tx, broker):
            continue
        if not include_transfers and _is_internal_transfer(tx):
            continue
        m_key = tx.executed_at.strftime("%Y-%m")
        available_months.add(m_key)
        merchant = _extract_merchant(tx)
        category = _infer_category(tx, rules)
        relevant_rows.append((tx, broker, merchant, category))

        amt = abs(tx.gross_amount)
        if tx.tx_type in ("DEPOSIT", "INTEREST", "DIVIDEND"):
            monthly_series[m_key]["income"] += amt
        else:
            monthly_series[m_key]["expenses"] += amt

    sorted_months = sorted(available_months, reverse=True)
    if month in (None, ""):
        selected_month = sorted_months[0] if sorted_months else None
    elif month == "all" or month in available_months or _MONTH_KEY_RE.fullmatch(month):
        selected_month = month
    else:
        selected_month = sorted_months[0] if sorted_months else None

    income_total = Decimal("0")
    expense_total = Decimal("0")
    by_category: dict[str, Decimal] = defaultdict(lambda: Decimal("0"))
    tx_count = 0

    for tx, _, _, category in relevant_rows:
        m_key = tx.executed_at.strftime("%Y-%m")
        if selected_month and selected_month != "all" and m_key != selected_month:
            continue
        tx_count += 1
        amt = abs(tx.gross_amount)
        if tx.tx_type in ("DEPOSIT", "INTEREST", "DIVIDEND"):
            income_total += amt
        else:
            expense_total += amt
            by_category[category] += amt

    net_savings = income_total - expense_total
    savings_rate = (
        (net_savings / income_total * Decimal("100")).quantize(Decimal("0.01"))
        if income_total > 0
        else Decimal("0.00")
    )

    categories_out = [
        {
            "category": cat,
            "amount": str(val.quantize(Decimal("0.01"))),
            "share_pct": str(
                (val / expense_total * Decimal("100")).quantize(Decimal("0.01"))
                if expense_total > 0
                else Decimal("0.00")
            ),
        }
        for cat, val in sorted(by_category.items(), key=lambda kv: kv[1], reverse=True)
    ]

    evolution = [
        {
            "month": m,
            "income": str(vals["income"].quantize(Decimal("0.01"))),
            "expenses": str(vals["expenses"].quantize(Decimal("0.01"))),
            "net": str((vals["income"] - vals["expenses"]).quantize(Decimal("0.01"))),
        }
        for m, vals in sorted(monthly_series.items())[-12:]
    ]

    return {
        "selected_month": selected_month or "all",
        "available_months": sorted_months,
        "categories_catalog": SAVINGS_CATEGORIES,
        "income": str(income_total.quantize(Decimal("0.01"))),
        "expenses": str(expense_total.quantize(Decimal("0.01"))),
        "net_savings": str(net_savings.quantize(Decimal("0.01"))),
        "savings_rate_pct": str(savings_rate),
        "transaction_count": tx_count,
        "by_category": categories_out,
        "monthly_evolution": evolution,
    }


async def list_savings_transactions(
    db: AsyncSession,
    *,
    month: str | None = None,
    category: str | None = None,
    broker: str | None = None,
    search: str | None = None,
    include_transfers: bool = False,
    limit: int = 200,
    owner_id: uuid.UUID | None = None,
) -> list[dict[str, Any]]:
    rules = await load_merchant_rules(db, owner_id=owner_id)
    rows = (
        await db.execute(
            select(Transaction, BrokerAccount.broker)
            .join(BrokerAccount, BrokerAccount.id == Transaction.broker_account_id)
            .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
            .where(owner_filter(Portfolio.owner_id, owner_id))
            .order_by(Transaction.executed_at.desc())
        )
    ).all()

    q = (search or "").strip().lower()
    out: list[dict[str, Any]] = []

    for tx, brk in rows:
        if not _is_cashflow_relevant(tx, brk):
            continue
        if not include_transfers and _is_internal_transfer(tx):
            continue
        if broker and brk != broker:
            continue
        if month and month != "all" and tx.executed_at.strftime("%Y-%m") != month:
            continue
        merchant = _extract_merchant(tx)
        cat = _infer_category(tx, rules)
        if category and cat != category:
            continue
        if q and q not in merchant.lower() and q not in cat.lower():
            continue

        is_in = tx.tx_type in ("DEPOSIT", "INTEREST", "DIVIDEND")
        out.append(
            {
                "id": str(tx.id),
                "date": tx.executed_at.date().isoformat(),
                "broker": brk,
                "merchant": merchant,
                "merchant_key": _normalize_merchant_key(merchant),
                "category": cat,
                "direction": "in" if is_in else "out",
                "amount": str(abs(tx.gross_amount).quantize(Decimal("0.01"))),
                "currency": tx.currency,
                "tx_type": tx.tx_type,
            }
        )
        if len(out) >= limit:
            break

    return out
