from app.parsers.base import BaseBrokerParser, BrokerType
from app.parsers.interactive_brokers import InteractiveBrokersParser
from app.parsers.revolut import RevolutParser
from app.parsers.revolut_x import RevolutXParser
from app.parsers.trade_republic import TradeRepublicParser
from app.parsers.trading212 import Trading212Parser

PARSER_REGISTRY: dict[BrokerType, BaseBrokerParser] = {
    BrokerType.TRADING_212: Trading212Parser(),
    BrokerType.TRADE_REPUBLIC: TradeRepublicParser(),
    BrokerType.REVOLUT_X: RevolutXParser(),
    BrokerType.REVOLUT: RevolutParser(),
    BrokerType.INTERACTIVE_BROKERS: InteractiveBrokersParser(),
}


def get_parser(broker: BrokerType) -> BaseBrokerParser:
    """Return the parser registered for a given broker."""
    return PARSER_REGISTRY[broker]


def detect_parser(filename: str, content: bytes) -> BaseBrokerParser | None:
    """Auto-detect the appropriate parser for an uploaded statement file."""
    for parser in PARSER_REGISTRY.values():
        if parser.can_parse(filename, content):
            return parser
    return None
