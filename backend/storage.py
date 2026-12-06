"""SQLite persistence for Signal Tracker (history + outcome evaluation) and user settings."""

from __future__ import annotations

import sqlite3
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

DB_PATH = Path(__file__).resolve().parent / "signals.db"


def _conn() -> sqlite3.Connection:
    con = sqlite3.connect(str(DB_PATH))
    con.row_factory = sqlite3.Row
    return con


def init_db() -> None:
    with _conn() as con:
        con.execute(
            """
            CREATE TABLE IF NOT EXISTS signals (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at INTEGER NOT NULL,
                symbol TEXT NOT NULL,
                direction TEXT NOT NULL,
                score INTEGER NOT NULL,
                grade TEXT NOT NULL,
                entry REAL NOT NULL,
                sl REAL NOT NULL,
                tp1 REAL NOT NULL,
                tp2 REAL NOT NULL,
                status TEXT NOT NULL DEFAULT 'PENDING',
                outcome_price REAL,
                pnl_pct REAL,
                closed_at INTEGER,
                note TEXT DEFAULT ''
            )
            """
        )
        con.execute(
            """
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
            """
        )


def get_settings() -> Dict[str, str]:
    with _conn() as con:
        rows = con.execute("SELECT key, value FROM settings").fetchall()
        return {r["key"]: r["value"] for r in rows}


def save_settings(updates: Dict[str, str]) -> Dict[str, str]:
    with _conn() as con:
        for k, v in updates.items():
            con.execute(
                "INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (k, str(v).strip()),
            )
    return get_settings()


def record_signal(
    symbol: str,
    direction: str,
    score: int,
    grade: str,
    entry: float,
    sl: float,
    tp1: float,
    tp2: float,
    note: str = "",
    cooldown_sec: int = 1800,
) -> Optional[int]:
    """Record a new signal if no identical open/recent signal exists within cooldown."""
    now = int(time.time())
    with _conn() as con:
        if cooldown_sec > 0:
            recent = con.execute(
                """
                SELECT id FROM signals
                WHERE symbol = ? AND direction = ? AND created_at > ?
                ORDER BY id DESC LIMIT 1
                """,
                (symbol, direction, now - cooldown_sec),
            ).fetchone()
            if recent:
                return None

        cur = con.execute(
            """
            INSERT INTO signals(created_at, symbol, direction, score, grade, entry, sl, tp1, tp2, status, note)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)
            """,
            (now, symbol, direction, score, grade, entry, sl, tp1, tp2, note),
        )
        return int(cur.lastrowid)


def evaluate_pending_signals(symbol: str, current_price: float) -> int:
    """Update PENDING signals for symbol when price hits TP1, TP2, or SL."""
    now = int(time.time())
    updated = 0
    with _conn() as con:
        rows = con.execute(
            "SELECT * FROM signals WHERE symbol = ? AND status = 'PENDING'",
            (symbol,),
        ).fetchall()
        for r in rows:
            direction = r["direction"]
            entry = float(r["entry"])
            sl = float(r["sl"])
            tp1 = float(r["tp1"])
            tp2 = float(r["tp2"])

            new_status = None
            if direction == "BULL":
                if current_price >= tp2:
                    new_status = "HIT_TP2"
                elif current_price >= tp1:
                    new_status = "HIT_TP1"
                elif current_price <= sl:
                    new_status = "HIT_SL"
            elif direction == "BEAR":
                if current_price <= tp2:
                    new_status = "HIT_TP2"
                elif current_price <= tp1:
                    new_status = "HIT_TP1"
                elif current_price >= sl:
                    new_status = "HIT_SL"

            if new_status:
                raw_pnl = ((current_price - entry) / max(entry, 1e-8)) * 100.0
                pnl = raw_pnl if direction == "BULL" else -raw_pnl
                con.execute(
                    """
                    UPDATE signals
                    SET status = ?, outcome_price = ?, pnl_pct = ?, closed_at = ?
                    WHERE id = ?
                    """,
                    (new_status, round(current_price, 4), round(pnl, 2), now, r["id"]),
                )
                updated += 1
    return updated


def list_signals(limit: int = 40) -> Dict[str, Any]:
    with _conn() as con:
        rows = con.execute("SELECT * FROM signals ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
        items: List[Dict[str, Any]] = [dict(r) for r in rows]

    closed = [x for x in items if x["status"] != "PENDING"]
    wins = [x for x in closed if x["status"] in ("HIT_TP1", "HIT_TP2")]
    losses = [x for x in closed if x["status"] == "HIT_SL"]
    winrate = round((len(wins) / len(closed)) * 100.0, 1) if closed else 0.0
    total_pnl = round(sum(float(x["pnl_pct"] or 0.0) for x in closed), 2)

    return {
        "items": items,
        "stats": {
            "total": len(items),
            "pending": len(items) - len(closed),
            "wins": len(wins),
            "losses": len(losses),
            "winratePct": winrate,
            "totalPnlPct": total_pnl,
        },
    }


def delete_signal(signal_id: int) -> bool:
    with _conn() as con:
        cur = con.execute("DELETE FROM signals WHERE id = ?", (signal_id,))
        return cur.rowcount > 0


init_db()
