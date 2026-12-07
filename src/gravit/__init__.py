"""Gravit: an agent-native gateway to financial data tools."""

from .gateway import Gateway
from .models import ToolSpec

__all__ = ["Gateway", "ToolSpec"]
__version__ = "0.1.0"
