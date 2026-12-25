import re
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation

CURRENCY_SYMBOLS: dict[str, str] = {
    "€": "EUR",
    "$": "USD",
    "£": "GBP",
    "CHF": "CHF",
    "CA$": "CAD",
    "C$": "CAD",
    "US$": "USD",
    "HK$": "HKD",
    "¥": "JPY",
    "kr": "SEK",
}

MONTH_MAP: dict[str, int] = {
    # Spanish
    "ene": 1,
    "enero": 1,
    "feb": 2,
    "febrero": 2,
    "mar": 3,
    "marzo": 3,
    "abr": 4,
    "abril": 4,
    "may": 5,
    "mayo": 5,
    "jun": 6,
    "junio": 6,
    "jul": 7,
    "julio": 7,
    "ago": 8,
    "agosto": 8,
    "sep": 9,
    "sept": 9,
    "septiembre": 9,
    "setiembre": 9,
    "oct": 10,
    "octubre": 10,
    "nov": 11,
    "noviembre": 11,
    "dic": 12,
    "diciembre": 12,
    # English
    "jan": 1,
    "january": 1,
    "february": 2,
    "march": 3,
    "apr": 4,
    "april": 4,
    "june": 6,
    "july": 7,
    "aug": 8,
    "august": 8,
    "september": 9,
    "october": 10,
    "november": 11,
    "dec": 12,
    "december": 12,
}

ISIN_RE = re.compile(r"^[A-Z]{2}[A-Z0-9]{9}[0-9]$")


def decode_statement_text(content: bytes) -> str:
    """Decode CSV/text statement bytes trying UTF-8-SIG, UTF-8, and Latin-1."""
    for encoding in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            return content.decode(encoding)
        except UnicodeDecodeError:
            continue
    return content.decode("latin-1", errors="replace")


def is_isin(value: str | None) -> bool:
    """Return True if value matches the ISO 6166 ISIN format."""
    if not value:
        return False
    return bool(ISIN_RE.match(value.strip().upper()))


def parse_plain_decimal(raw: str | None, default: Decimal | None = None) -> Decimal | None:
    """Parse standard dot-decimal numeric strings (including scientific notation)."""
    if raw is None:
        return default
    cleaned = raw.strip().replace("\xa0", "").replace(" ", "")
    if not cleaned:
        return default
    try:
        return Decimal(cleaned)
    except InvalidOperation:
        return default


def parse_localized_money(raw: str | None) -> tuple[Decimal | None, str | None]:
    """Parse localized money values like '66.883,42$', '+ 58.503,94€', or '-1.234,56 EUR'.

    Returns (Decimal amount | None, ISO currency code | None).
    """
    if raw is None:
        return None, None
    text = raw.replace("\xa0", " ").strip()
    if not text:
        return None, None

    currency: str | None = None
    for sym, code in sorted(CURRENCY_SYMBOLS.items(), key=lambda kv: len(kv[0]), reverse=True):
        if sym in text:
            currency = code
            text = text.replace(sym, " ")
            break

    # Check for trailing/leading 3-letter ISO currency code
    if currency is None:
        iso_match = re.search(r"\b([A-Z]{3})\b", text)
        if iso_match:
            currency = iso_match.group(1)
            text = text.replace(currency, " ")

    # Normalize sign and whitespace ("+ 58.503,94" -> "+58.503,94")
    text = re.sub(r"\s+", "", text)
    if not text:
        return None, currency

    # Determine decimal separator when both '.' and ',' are present, or only one
    if "," in text and "." in text:
        if text.rfind(",") > text.rfind("."):
            # European format: 1.234,56
            text = text.replace(".", "").replace(",", ".")
        else:
            # US format: 1,234.56
            text = text.replace(",", "")
    elif "," in text:
        # European decimal comma: 0,00053825 or 100,00
        text = text.replace(",", ".")

    try:
        return Decimal(text), currency
    except InvalidOperation:
        return None, currency


def parse_iso_utc(raw: str) -> datetime:
    """Parse ISO-8601 datetime strings (with 'Z', '+00:00', or date-only) to UTC."""
    text = raw.strip().replace("Z", "+00:00")
    if " " in text and "T" not in text:
        text = text.replace(" ", "T", 1)
    dt = datetime.fromisoformat(text)
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def parse_localized_datetime(raw: str) -> datetime:
    """Parse Spanish/English statement timestamps into UTC datetimes.

    Supports:
    - '11 feb 2026, 10:13:49'
    - '27 mar 2026, 0:46:33'
    - '8 dic 2025'
    - '21.07.26'
    - 'Diciembre 22, 2026'
    - '2026-12-22'
    """
    text = raw.replace("\xa0", " ").strip().rstrip(".")
    # Try ISO first
    try:
        return parse_iso_utc(text)
    except ValueError:
        pass

    # DD.MM.YY or DD.MM.YYYY
    m_dot = re.match(r"^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$", text)
    if m_dot:
        day, month, year = int(m_dot.group(1)), int(m_dot.group(2)), int(m_dot.group(3))
        if year < 100:
            year += 2000
        return datetime(year, month, day, tzinfo=UTC)

    # '11 feb 2026, 10:13:49' or '8 dic 2025'
    m_dmy = re.match(
        r"^(\d{1,2})\s+([A-Za-zÁÉÍÓÚáéíóú]+)\.?\s+(\d{4})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$",
        text,
    )
    if m_dmy:
        day = int(m_dmy.group(1))
        month_name = m_dmy.group(2).lower().rstrip(".")
        year = int(m_dmy.group(3))
        hour = int(m_dmy.group(4) or 0)
        minute = int(m_dmy.group(5) or 0)
        second = int(m_dmy.group(6) or 0)
        month = MONTH_MAP.get(month_name)
        if month is not None:
            return datetime(year, month, day, hour, minute, second, tzinfo=UTC)

    # 'Diciembre 22, 2026' or 'December 22, 2026'
    m_mdy = re.match(r"^([A-Za-zÁÉÍÓÚáéíóú]+)\s+(\d{1,2}),\s*(\d{4})$", text)
    if m_mdy:
        month_name = m_mdy.group(1).lower().rstrip(".")
        day = int(m_mdy.group(2))
        year = int(m_mdy.group(3))
        month = MONTH_MAP.get(month_name)
        if month is not None:
            return datetime(year, month, day, tzinfo=UTC)

    raise ValueError(f"Unsupported date format: {raw!r}")
