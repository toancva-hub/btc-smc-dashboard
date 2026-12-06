"""FastAPI server for BTC SMC Pro Intelligence Dashboard (SMC OB/FVG, Derivatives, AI Copilot, Backtest, Scanner, Tracker, Alerts)."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Dict

from fastapi import FastAPI, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from ai_copilot import generate_ai_analysis
from backtest import run_backtest
from indicators import (
    build_signal_engine,
    compute_hms_microstructure,
    compute_liquidity_contour,
    compute_market_waves,
)
from market_data import fetch_derivatives_flow, fetch_ohlcv
from notifier import format_alert_text, send_alert
from scanner import scan_watchlist
from storage import (
    delete_signal,
    evaluate_pending_signals,
    get_settings,
    list_signals,
    record_signal,
    save_settings,
)


async def _background_scanner_loop() -> None:
    """Periodically evaluate open signals and auto-alert on high-confluence watchlist setups."""
    while True:
        try:
            await asyncio.sleep(60)
            settings = get_settings()
            auto_alert = settings.get("auto_alerts", "false").lower() == "true"
            scanned = await scan_watchlist()
            for item in scanned:
                evaluate_pending_signals(item["symbol"], float(item["price"]))
                if item["score"] >= 72 or item["allThreeAgree"]:
                    plan = item["plan"]
                    if plan["direction"] in ("BULL", "BEAR"):
                        sig_id = record_signal(
                            symbol=item["symbol"],
                            direction=plan["direction"],
                            score=item["score"],
                            grade=item["grade"],
                            entry=plan["entry"],
                            sl=plan["sl"],
                            tp1=plan["tp1"],
                            tp2=plan["tp2"],
                            note="Auto Scanner",
                            cooldown_sec=3600,
                        )
                        if sig_id and auto_alert:
                            msg = format_alert_text(item["symbol"], plan, item["score"], "Auto Watchlist Scanner")
                            await send_alert(msg)
        except asyncio.CancelledError:
            return
        except Exception:
            await asyncio.sleep(15)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    task = asyncio.create_task(_background_scanner_loop())
    try:
        yield
    finally:
        task.cancel()


app = FastAPI(title="BTC SMC Pro Intelligence Dashboard API", version="2.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


async def build_dashboard_snapshot(symbol: str = "BTC-USDT") -> Dict[str, Any]:
    """Fetch multi-TF OHLCV + Derivatives in parallel and compute all indicators, confluence, and trade plan."""
    df_5m, df_15m, df_1h, df_4h, df_1d, derivatives = await asyncio.gather(
        fetch_ohlcv(symbol, "5m", 160),
        fetch_ohlcv(symbol, "15m", 100),
        fetch_ohlcv(symbol, "1h", 160),
        fetch_ohlcv(symbol, "4h", 100),
        fetch_ohlcv(symbol, "1D", 140),
        fetch_derivatives_flow(symbol),
    )

    hms = compute_hms_microstructure(df_1d)
    liq = compute_liquidity_contour(df_5m)
    waves = compute_market_waves(
        df_1h,
        {"5m": df_5m, "15m": df_15m, "1h": df_1h, "4h": df_4h, "1D": df_1d},
    )
    engine = build_signal_engine(symbol, hms, liq, waves, derivatives)

    last_price = float(df_5m.iloc[-1]["close"])
    prev_day = float(df_1d.iloc[-2]["close"]) if len(df_1d) > 1 else last_price
    change_pct = ((last_price - prev_day) / max(prev_day, 1e-6)) * 100.0

    # Keep SQLite signal tracker updated against live price
    evaluate_pending_signals(symbol, last_price)
    if engine["confluence"]["score"] >= 75 or engine["confluence"]["allThreeAgree"]:
        plan = engine["tradePlan"]
        if plan["direction"] in ("BULL", "BEAR"):
            record_signal(
                symbol=symbol,
                direction=plan["direction"],
                score=engine["confluence"]["score"],
                grade=plan["grade"],
                entry=plan["entry"],
                sl=plan["sl"],
                tp1=plan["tp1"],
                tp2=plan["tp2"],
                note="Live Confluence",
                cooldown_sec=3600,
            )

    return {
        "symbol": symbol,
        "price": round(last_price, 4 if last_price < 5 else 2),
        "changePct": round(change_pct, 2),
        "derivatives": derivatives,
        "hms": hms,
        "liq": liq,
        "waves": waves,
        "engine": engine,
    }


class SettingsPayload(BaseModel):
    telegram_bot_token: str = ""
    telegram_chat_id: str = ""
    discord_webhook_url: str = ""
    gemini_api_key: str = ""
    openai_api_key: str = ""
    auto_alerts: str = "false"


@app.get("/api/health")
async def health() -> Dict[str, str]:
    return {"status": "ok", "version": "3.0.0"}


@app.get("/api/dashboard")
async def get_dashboard(symbol: str = Query(default="BTC-USDT")) -> Dict[str, Any]:
    return await build_dashboard_snapshot(symbol)


@app.post("/api/ai/analyze")
async def ai_analyze(symbol: str = Query(default="BTC-USDT")) -> Dict[str, Any]:
    snapshot = await build_dashboard_snapshot(symbol)
    result = await generate_ai_analysis(snapshot)
    return {"symbol": symbol, "price": snapshot["price"], **result}


@app.get("/api/backtest")
async def get_backtest(
    symbol: str = Query(default="BTC-USDT"),
    timeframe: str = Query(default="1h"),
    bars: int = Query(default=1000),
) -> Dict[str, Any]:
    return await run_backtest(symbol=symbol, timeframe=timeframe, bars=bars)


@app.get("/api/scanner")
async def get_scanner() -> Dict[str, Any]:
    items = await scan_watchlist()
    return {"items": items}


@app.get("/api/tracker")
async def get_tracker() -> Dict[str, Any]:
    return list_signals(40)


@app.post("/api/tracker/record")
async def manual_record(symbol: str = Query(default="BTC-USDT")) -> Dict[str, Any]:
    snap = await build_dashboard_snapshot(symbol)
    plan = snap["engine"]["tradePlan"]
    direction = plan["direction"] if plan["direction"] in ("BULL", "BEAR") else "BULL"
    sig_id = record_signal(
        symbol=symbol,
        direction=direction,
        score=snap["engine"]["confluence"]["score"],
        grade=plan["grade"],
        entry=plan["entry"],
        sl=plan["sl"],
        tp1=plan["tp1"],
        tp2=plan["tp2"],
        note="Manual Snapshot",
        cooldown_sec=0,
    )
    return {"recordedId": sig_id, **list_signals(40)}


@app.delete("/api/tracker/{signal_id}")
async def remove_tracked(signal_id: int) -> Dict[str, Any]:
    ok = delete_signal(signal_id)
    return {"deleted": ok, **list_signals(40)}


@app.get("/api/settings")
async def read_settings() -> Dict[str, str]:
    s = get_settings()
    # Return masked indicators + safe keys
    return {
        "telegram_bot_token": s.get("telegram_bot_token", ""),
        "telegram_chat_id": s.get("telegram_chat_id", ""),
        "discord_webhook_url": s.get("discord_webhook_url", ""),
        "gemini_api_key": s.get("gemini_api_key", ""),
        "openai_api_key": s.get("openai_api_key", ""),
        "auto_alerts": s.get("auto_alerts", "false"),
    }


@app.post("/api/settings")
async def update_settings(payload: SettingsPayload) -> Dict[str, str]:
    return save_settings(payload.model_dump())


@app.post("/api/alerts/test")
async def test_alert(symbol: str = Query(default="BTC-USDT")) -> Dict[str, Any]:
    snap = await build_dashboard_snapshot(symbol)
    msg = format_alert_text(symbol, snap["engine"]["tradePlan"], snap["engine"]["confluence"]["score"], "Test Alert from Dashboard")
    res = await send_alert(msg)
    return {"message": msg, "results": res}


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
