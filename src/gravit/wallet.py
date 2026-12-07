from __future__ import annotations

import json
import sqlite3
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .models import BudgetExceeded, InsufficientFunds

# Money is stored as integer micro-dollars to avoid float drift.
MICRO = 1_000_000


def to_micro(usd: float) -> int:
    return int(round(usd * MICRO))


def to_usd(micro: int) -> float:
    return round(micro / MICRO, 6)


_SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ledger (
    id TEXT PRIMARY KEY,
    ts REAL NOT NULL,
    kind TEXT NOT NULL,          -- topup | charge
    amount_micro INTEGER NOT NULL, -- positive for topup, negative for charge
    tool_id TEXT,
    meta TEXT
);
"""


class Wallet:
    """A local prepaid wallet with spend controls.

    Each agent (or workspace) gets its own SQLite file. Spend controls:
      * ``max_per_run_usd``  - refuse any single call priced above this
      * ``daily_limit_usd``  - cap total spend per UTC day
    Charges happen only after a tool returns successfully.
    """

    def __init__(self, path: str | Path, initial_credit_usd: float = 1.0):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._db = sqlite3.connect(self.path, check_same_thread=False)
        self._db.executescript(_SCHEMA)
        if self._get("initialized") is None:
            self._set("initialized", "1")
            self._set("max_per_run_usd", "0.05")
            self._set("daily_limit_usd", "1.0")
            if initial_credit_usd > 0:
                self.topup(initial_credit_usd, note="welcome credit")
            self._db.commit()

    # -- settings -------------------------------------------------------
    def _get(self, key: str) -> str | None:
        row = self._db.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
        return row[0] if row else None

    def _set(self, key: str, value: str) -> None:
        self._db.execute(
            "INSERT INTO settings(key,value) VALUES(?,?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (key, value),
        )

    def set_limits(
        self, max_per_run_usd: float | None = None, daily_limit_usd: float | None = None
    ) -> dict[str, Any]:
        with self._lock:
            if max_per_run_usd is not None:
                self._set("max_per_run_usd", str(max_per_run_usd))
            if daily_limit_usd is not None:
                self._set("daily_limit_usd", str(daily_limit_usd))
            self._db.commit()
        return self.status()

    # -- balances -------------------------------------------------------
    def _balance_micro(self) -> int:
        return self._db.execute("SELECT COALESCE(SUM(amount_micro),0) FROM ledger").fetchone()[0]

    def _spent_today_micro(self) -> int:
        start = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
        return -self._db.execute(
            "SELECT COALESCE(SUM(amount_micro),0) FROM ledger WHERE kind='charge' AND ts>=?",
            (start.timestamp(),),
        ).fetchone()[0]

    def status(self) -> dict[str, Any]:
        return {
            "balance_usd": to_usd(self._balance_micro()),
            "spent_today_usd": to_usd(self._spent_today_micro()),
            "max_per_run_usd": float(self._get("max_per_run_usd") or 0),
            "daily_limit_usd": float(self._get("daily_limit_usd") or 0),
        }

    def topup(self, usd: float, note: str = "") -> dict[str, Any]:
        if usd <= 0:
            raise ValueError("top-up amount must be positive")
        with self._lock:
            self._insert("topup", to_micro(usd), None, {"note": note})
            self._db.commit()
        return self.status()

    # -- spending -------------------------------------------------------
    def check(self, price_usd: float, tool_id: str) -> None:
        """Raise if a run at this price would violate balance or limits."""
        price = to_micro(price_usd)
        s = self.status()
        if price > to_micro(s["max_per_run_usd"]):
            raise BudgetExceeded(
                f"{tool_id} costs ${price_usd} which is above the per-run cap "
                f"${s['max_per_run_usd']}",
                tool_id=tool_id,
                price_usd=price_usd,
                max_per_run_usd=s["max_per_run_usd"],
            )
        if self._spent_today_micro() + price > to_micro(s["daily_limit_usd"]):
            raise BudgetExceeded(
                "Daily spend limit reached",
                spent_today_usd=s["spent_today_usd"],
                daily_limit_usd=s["daily_limit_usd"],
            )
        if price > self._balance_micro():
            raise InsufficientFunds(
                "Wallet balance too low", balance_usd=s["balance_usd"], price_usd=price_usd
            )

    def charge(self, price_usd: float, tool_id: str, meta: dict[str, Any] | None = None) -> str:
        with self._lock:
            self.check(price_usd, tool_id)
            run_id = self._insert("charge", -to_micro(price_usd), tool_id, meta or {})
            self._db.commit()
            return run_id

    def _insert(self, kind: str, amount: int, tool_id: str | None, meta: dict[str, Any]) -> str:
        rid = "run_" + uuid.uuid4().hex[:16] if kind == "charge" else "top_" + uuid.uuid4().hex[:16]
        self._db.execute(
            "INSERT INTO ledger(id,ts,kind,amount_micro,tool_id,meta) VALUES(?,?,?,?,?,?)",
            (rid, time.time(), kind, amount, tool_id, json.dumps(meta)),
        )
        return rid

    def history(self, limit: int = 20) -> list[dict[str, Any]]:
        rows = self._db.execute(
            "SELECT id,ts,kind,amount_micro,tool_id,meta FROM ledger ORDER BY ts DESC LIMIT ?",
            (limit,),
        ).fetchall()
        return [
            {
                "id": r[0],
                "time": datetime.fromtimestamp(r[1], timezone.utc).isoformat(timespec="seconds"),
                "kind": r[2],
                "amount_usd": to_usd(r[3]),
                "tool_id": r[4],
                "meta": json.loads(r[5] or "{}"),
            }
            for r in rows
        ]
