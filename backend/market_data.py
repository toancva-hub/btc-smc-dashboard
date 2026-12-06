"""Live OHLCV + Derivatives market data fetcher (OKX public API with resilient fallback)."""

from __future__ import annotations

import math
import time
from typing import Any, Dict, List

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


async def fetch_ohlcv_paginated(symbol: str = "BTC-USDT", timeframe: str = "1h", total_bars: int = 1000) -> pd.DataFrame:
    """Fetch 1,000+ historical candles from OKX using pagination (`after` cursor)."""
    bar = OKX_BAR_MAP.get(timeframe, "1H")
    url = "https://www.okx.com/api/v5/market/candles"
    collected: List[Dict[str, Any]] = []
    seen_ts = set()
    after_cursor = None

    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            for _ in range(max(1, (total_bars + 299) // 300)):
                params: Dict[str, str] = {"instId": symbol, "bar": bar, "limit": "300"}
                if after_cursor:
                    params["after"] = str(after_cursor)
                resp = await client.get(url, params=params)
                resp.raise_for_status()
                rows: List[List[str]] = resp.json().get("data", [])
                if not rows:
                    break
                for r in rows:
                    ts = int(r[0]) // 1000
                    if ts not in seen_ts:
                        seen_ts.add(ts)
                        collected.append(
                            {
                                "time": ts,
                                "open": float(r[1]),
                                "high": float(r[2]),
                                "low": float(r[3]),
                                "close": float(r[4]),
                                "volume": float(r[5]),
                            }
                        )
                after_cursor = rows[-1][0]
                if len(collected) >= total_bars:
                    break
        if collected:
            collected.sort(key=lambda x: x["time"])
            return pd.DataFrame(collected[-total_bars:])
    except Exception:
        pass

    return _generate_fallback_ohlcv(symbol, timeframe, total_bars)


async def fetch_derivatives_flow(symbol: str = "BTC-USDT") -> Dict[str, Any]:
    """Fetch Funding Rate, Open Interest, and Long/Short Ratio from OKX public endpoints."""
    base_ccy = symbol.split("-")[0]
    swap_id = f"{symbol}-SWAP"

    funding_rate = 0.0001
    open_interest = 0.0
    long_short_ratio = 1.0
    source = "OKX"

    try:
        async with httpx.AsyncClient(timeout=6.0) as client:
            r_fr, r_oi, r_ls = await _gather_ignore(
                client.get("https://www.okx.com/api/v5/public/funding-rate", params={"instId": swap_id}),
                client.get(
                    "https://www.okx.com/api/v5/public/open-interest",
                    params={"instType": "SWAP", "instId": swap_id},
                ),
                client.get(
                    "https://www.okx.com/api/v5/rubik/stat/contracts/long-short-account-ratio",
                    params={"ccy": base_ccy, "period": "1H"},
                ),
            )
            if r_fr and r_fr.status_code == 200:
                d = r_fr.json().get("data", [])
                if d:
                    funding_rate = float(d[0].get("fundingRate", 0.0001))
            if r_oi and r_oi.status_code == 200:
                d = r_oi.json().get("data", [])
                if d:
                    open_interest = float(d[0].get("oiCcy", d[0].get("oi", 0.0)))
            if r_ls and r_ls.status_code == 200:
                d = r_ls.json().get("data", [])
                if d:
                    long_short_ratio = float(d[0][1])
    except Exception:
        source = "FALLBACK"

    funding_pct = round(funding_rate * 100.0, 4)
    # Contrarian crowding interpretation
    if funding_pct > 0.03 or long_short_ratio > 1.8:
        sentiment = "CROWDED LONG"
        edge = "BEAR"
    elif funding_pct < -0.01 or long_short_ratio < 0.75:
        sentiment = "CROWDED SHORT"
        edge = "BULL"
    else:
        sentiment = "BALANCED"
        edge = "NEUTRAL"

    return {
        "fundingRatePct": funding_pct,
        "openInterest": round(open_interest, 2),
        "longShortRatio": round(long_short_ratio, 2),
        "sentiment": sentiment,
        "edge": edge,
        "source": source,
    }


async def _gather_ignore(*coros):
    import asyncio

    results = await asyncio.gather(*coros, return_exceptions=True)
    return [None if isinstance(r, Exception) else r for r in results]


def _generate_fallback_ohlcv(symbol: str, timeframe: str, limit: int) -> pd.DataFrame:
    """Deterministic-yet-live synthetic OHLCV generator for offline mode."""
    base_map = {
        "BTC": 60000.0,
        "ETH": 3000.0,
        "SOL": 150.0,
        "BNB": 580.0,
        "XRP": 0.62,
        "DOGE": 0.16,
        "SUI": 1.85,
        "AVAX": 28.0,
    }
    ccy = symbol.split("-")[0]
    base_price = base_map.get(ccy, 100.0)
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
        c = max(o * (1.0 + drift), 0.0001)
        wick_up = abs(rng.normal(0, 0.004)) * max(o, c)
        wick_dn = abs(rng.normal(0, 0.004)) * min(o, c)
        h = max(o, c) + wick_up
        l = max(min(o, c) - wick_dn, 0.0001)
        v = float(abs(rng.normal(120, 45)) + 15)
        dec = 4 if base_price < 5 else 2
        rows.append(
            {
                "time": t,
                "open": round(o, dec),
                "high": round(h, dec),
                "low": round(l, dec),
                "close": round(c, dec),
                "volume": round(v, 2),
            }
        )
        price = c
    return pd.DataFrame(rows)
