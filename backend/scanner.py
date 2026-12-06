"""Multi-coin SMC Confluence Scanner across Top Crypto Watchlist."""

from __future__ import annotations

import asyncio
from typing import Any, Dict, List

from indicators import (
    build_signal_engine,
    compute_hms_microstructure,
    compute_liquidity_contour,
    compute_market_waves,
)
from market_data import fetch_derivatives_flow, fetch_ohlcv

WATCHLIST: List[str] = [
    "BTC-USDT",
    "ETH-USDT",
    "SOL-USDT",
    "BNB-USDT",
    "XRP-USDT",
    "DOGE-USDT",
    "SUI-USDT",
    "AVAX-USDT",
]


async def _scan_one(symbol: str) -> Dict[str, Any]:
    df_5m, df_1h, df_1d, deriv = await asyncio.gather(
        fetch_ohlcv(symbol, "5m", 90),
        fetch_ohlcv(symbol, "1h", 90),
        fetch_ohlcv(symbol, "1D", 80),
        fetch_derivatives_flow(symbol),
    )
    hms = compute_hms_microstructure(df_1d)
    liq = compute_liquidity_contour(df_5m)
    waves = compute_market_waves(df_1h, {"5m": df_5m, "15m": df_5m, "1h": df_1h, "4h": df_1h, "1D": df_1d})
    engine = build_signal_engine(symbol, hms, liq, waves, deriv)

    price = float(df_5m["close"].iloc[-1])
    prev = float(df_1d["close"].iloc[-2]) if len(df_1d) > 1 else price
    chg = round(((price - prev) / max(prev, 1e-6)) * 100.0, 2)

    return {
        "symbol": symbol,
        "price": round(price, 4 if price < 5 else 2),
        "changePct": chg,
        "score": engine["confluence"]["score"],
        "direction": engine["confluence"]["direction"],
        "allThreeAgree": engine["confluence"]["allThreeAgree"],
        "grade": engine["tradePlan"]["grade"],
        "plan": engine["tradePlan"],
        "fundingPct": deriv["fundingRatePct"],
        "hmsBias": hms["bias"],
        "liqBias": liq["bias"],
        "wavesBias": waves["bias"],
    }


async def scan_watchlist(symbols: List[str] | None = None) -> List[Dict[str, Any]]:
    targets = symbols or WATCHLIST
    results = await asyncio.gather(*[_scan_one(s) for s in targets], return_exceptions=True)
    valid = [r for r in results if isinstance(r, dict)]
    return sorted(valid, key=lambda x: (x["allThreeAgree"], x["score"]), reverse=True)
