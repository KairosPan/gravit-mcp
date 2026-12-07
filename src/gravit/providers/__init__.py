from .base import Provider
from .coingecko import CoinGecko
from .demo import Demo
from .fred import Fred
from .frankfurter import Frankfurter
from .sec import SecEdgar
from .stooq import Stooq
from .yahoo import Yahoo


def default_providers() -> list[Provider]:
    return [Demo(), Yahoo(), Stooq(), SecEdgar(), Frankfurter(), CoinGecko(), Fred()]


__all__ = [
    "Provider",
    "Demo",
    "Yahoo",
    "Stooq",
    "SecEdgar",
    "Frankfurter",
    "CoinGecko",
    "Fred",
    "default_providers",
]
