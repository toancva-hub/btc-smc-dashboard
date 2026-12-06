"""Live OHLCV market data fetcher with OKX primary source and resilient fallback."""

from __future__ import annotations

import math
import time
from typing import Dict, List

import httpx
import numpy as np
import pandas as pd

OKX_BAR_MAP: Dict[str, str] = {
    "5m": "5m",
    "15m": "15m",
    "1h": "1H",
    "4h": "4H",
    "1D": "1Dutc",
}

TF_SECONDS: Dict[str, int] = {
    "5m": 300,
    "15m": 900,
    "1h": 3600,
    "4h": 14400,
    "1D": 86400,
}


async def fetch_ohlcv(symbol: str = "BTC-USDT", timeframe: str = "1h", limit: int = 180) -> pd.DataFrame:
    """Fetch OHLCV candles from OKX public API, falling back to synthetic data if unreachable."""
    bar = OKX_BAR_MAP.get(timeframe, "1H")
    url = "https://www.okx.com/api/v5/market/candles"
    params = {"instId": symbol, "bar": bar, "limit": str(min(limit, 300))}

    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.get(url, params=params)
            resp.raise_for_status()
            payload = resp.json()
            rows: List[List[str]] = payload.get("data", [])
            if rows:
                # OKX returns newest-first: [ts_ms, o, h, l, c, vol, ...]
                parsed = [
                    {
                        "time": int(r[0]) // 1000,
                        "open": float(r[1]),
                        "high": float(r[2]),
                        "low": float(r[3]),
                        "close": float(r[4]),
                        "volume": float(r[5]),
                    }
                    for r in reversed(rows)
                ]
                return pd.DataFrame(parsed)
    except Exception:
        pass

    return _generate_fallback_ohlcv(symbol, timeframe, limit)


def _generate_fallback_ohlcv(symbol: str, timeframe: str, limit: int) -> pd.DataFrame:
    """Deterministic-yet-live synthetic BTC/ETH/SOL OHLCV generator for offline mode."""
    base_price = 60000.0 if "BTC" in symbol else (3200.0 if "ETH" in symbol else 160.0)
    step = TF_SECONDS.get(timeframe, 3600)
    now = int(time.time())
    start = now - limit * step

    rng = np.random.default_rng(int(now // step) + hash(symbol + timeframe) % 10000)
    price = base_price
    rows = []
    for i in range(limit):
        t = start + i * step
        wave = math.sin(i / 14.0) * 0.004 + math.cos(i / 31.0) * 0.003
        drift = wave + rng.normal(0, 0.0065)
        o = price
        c = max(o * (1.0 + drift), 1.0)
        wick_up = abs(rng.normal(0, 0.004)) * max(o, c)
        wick_dn = abs(rng.normal(0, 0.004)) * min(o, c)
        h = max(o, c) + wick_up
        l = max(min(o, c) - wick_dn, 0.5)
        v = float(abs(rng.normal(120, 45)) + 15)
        rows.append({"time": t, "open": round(o, 2), "high": round(h, 2), "low": round(l, 2), "close": round(c, 2), "volume": round(v, 2)})
        price = c
    return pd.DataFrame(rows)
