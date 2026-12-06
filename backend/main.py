"""FastAPI server for the live BTC SMC + TradingView Lightweight Charts dashboard."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any, Dict

from fastapi import FastAPI, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from indicators import (
    build_signal_engine,
    compute_hms_microstructure,
    compute_liquidity_contour,
    compute_market_waves,
)
from market_data import fetch_ohlcv

app = FastAPI(title="BTC SMC 3-Indicator Dashboard API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


async def build_dashboard_snapshot(symbol: str = "BTC-USDT") -> Dict[str, Any]:
    """Fetch multi-timeframe data in parallel and compute all 3 indicators + signal log."""
    df_5m, df_15m, df_1h, df_4h, df_1d = await asyncio.gather(
        fetch_ohlcv(symbol, "5m", 160),
        fetch_ohlcv(symbol, "15m", 100),
        fetch_ohlcv(symbol, "1h", 160),
        fetch_ohlcv(symbol, "4h", 100),
        fetch_ohlcv(symbol, "1D", 140),
    )

    hms = compute_hms_microstructure(df_1d)
    liq = compute_liquidity_contour(df_5m)
    waves = compute_market_waves(
        df_1h,
        {"5m": df_5m, "15m": df_15m, "1h": df_1h, "4h": df_4h, "1D": df_1d},
    )
    engine = build_signal_engine(symbol, hms, liq, waves)

    last_candle = df_5m.iloc[-1]
    prev_day = df_1d.iloc[-2] if len(df_1d) > 1 else df_1d.iloc[-1]
    change_pct = ((float(last_candle["close"]) - float(prev_day["close"])) / max(float(prev_day["close"]), 1.0)) * 100.0

    return {
        "symbol": symbol,
        "price": round(float(last_candle["close"]), 2),
        "changePct": round(change_pct, 2),
        "hms": hms,
        "liq": liq,
        "waves": waves,
        "engine": engine,
    }


@app.get("/api/health")
async def health() -> Dict[str, str]:
    return {"status": "ok"}


@app.get("/api/dashboard")
async def get_dashboard(symbol: str = Query(default="BTC-USDT")) -> Dict[str, Any]:
    return await build_dashboard_snapshot(symbol)


@app.websocket("/ws/live")
async def ws_live(websocket: WebSocket, symbol: str = "BTC-USDT") -> None:
    await websocket.accept()
    try:
        while True:
            snapshot = await build_dashboard_snapshot(symbol)
            await websocket.send_json(snapshot)
            await asyncio.sleep(5)
    except WebSocketDisconnect:
        return


# Serve built frontend automatically (prefers frontend/dist, falls back to prebuilt backend/static)
FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
PREBUILT_STATIC = Path(__file__).resolve().parent / "static"
STATIC_DIR = FRONTEND_DIST if FRONTEND_DIST.exists() else PREBUILT_STATIC
if STATIC_DIR.exists():
    app.mount("/", StaticFiles(directory=str(STATIC_DIR), html=True), name="frontend")
