"""v3.0 1,000-bar Backtester with ADX Regime Filter, Structural SL, and Realistic Fee + Slippage (0.12%)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List

from indicators import _adx, _atr, _ema, _rsi
from market_data import fetch_ohlcv_paginated


async def run_backtest(symbol: str = "BTC-USDT", timeframe: str = "1h", bars: int = 1000) -> Dict[str, Any]:
    """Simulate the ADX-filtered SMC + Wave strategy over ~1,000 historical candles."""
    df = await fetch_ohlcv_paginated(symbol, timeframe, min(bars, 1200))
    if len(df) < 80:
        return {"symbol": symbol, "timeframe": timeframe, "bars": len(df), "summary": {}, "trades": []}

    close = df["close"]
    ema9 = _ema(close, 9)
    ema21 = _ema(close, 21)
    ema50 = _ema(close, 50)
    atr = _atr(df, 14)
    rsi = _rsi(close, 14)
    adx = _adx(df, 14)

    trades: List[Dict[str, Any]] = []
    equity = 100.0
    peak = 100.0
    max_dd = 0.0
    gross_profit = 0.0
    gross_loss = 0.0

    i = 55
    while i < len(df) - 3:
        # ADX Sideway Filter: skip choppy markets
        if float(adx.iloc[i]) < 18.0:
            i += 1
            continue

        c = float(close.iloc[i])
        a = max(float(atr.iloc[i]), 1e-6)
        r = float(rsi.iloc[i])

        prev_low = float(df["low"].iloc[i - 12 : i].min())
        prev_high = float(df["high"].iloc[i - 12 : i].max())
        swept_low = float(df["low"].iloc[i]) < prev_low and c > prev_low
        swept_high = float(df["high"].iloc[i]) > prev_high and c < prev_high

        bull_trend = float(ema9.iloc[i]) > float(ema21.iloc[i]) and float(ema21.iloc[i]) > float(ema50.iloc[i])
        bear_trend = float(ema9.iloc[i]) < float(ema21.iloc[i]) and float(ema21.iloc[i]) < float(ema50.iloc[i])

        bull_signal = bull_trend and r < 66 and (swept_low or float(ema9.iloc[i - 1]) <= float(ema21.iloc[i - 1]))
        bear_signal = bear_trend and r > 34 and (swept_high or float(ema9.iloc[i - 1]) >= float(ema21.iloc[i - 1]))

        if not (bull_signal or bear_signal):
            i += 1
            continue

        side = "LONG" if bull_signal else "SHORT"
        entry = c
        # Structural SL anchored to recent 12-bar swing + 0.35 ATR buffer (clamped 0.9..2.5 ATR)
        if side == "LONG":
            sl_dist = max(a * 0.9, min(a * 2.5, entry - (prev_low - a * 0.35)))
            sl = entry - sl_dist
            tp = entry + sl_dist * 1.8
        else:
            sl_dist = max(a * 0.9, min(a * 2.5, (prev_high + a * 0.35) - entry))
            sl = entry + sl_dist
            tp = entry - sl_dist * 1.8

        outcome = "OPEN"
        exit_price = entry
        exit_idx = min(i + 30, len(df) - 1)

        for j in range(i + 1, min(i + 31, len(df))):
            hi = float(df["high"].iloc[j])
            lo = float(df["low"].iloc[j])
            if side == "LONG":
                if lo <= sl:
                    outcome = "LOSS"
                    exit_price = sl
                    exit_idx = j
                    break
                if hi >= tp:
                    outcome = "WIN"
                    exit_price = tp
                    exit_idx = j
                    break
            else:
                if hi >= sl:
                    outcome = "LOSS"
                    exit_price = sl
                    exit_idx = j
                    break
                if lo <= tp:
                    outcome = "WIN"
                    exit_price = tp
                    exit_idx = j
                    break

        if outcome == "OPEN":
            exit_price = float(df["close"].iloc[exit_idx])
            raw = (exit_price - entry) if side == "LONG" else (entry - exit_price)
            outcome = "WIN" if raw > 0 else "LOSS"

        pnl_pct = ((exit_price - entry) / entry * 100.0) if side == "LONG" else ((entry - exit_price) / entry * 100.0)
        # Deduct realistic 0.12% (taker fees + slippage)
        pnl_pct -= 0.12

        equity *= 1.0 + pnl_pct / 100.0
        peak = max(peak, equity)
        max_dd = max(max_dd, ((peak - equity) / peak) * 100.0)

        if pnl_pct > 0:
            gross_profit += pnl_pct
        else:
            gross_loss += abs(pnl_pct)

        trades.append(
            {
                "time": datetime.fromtimestamp(int(df["time"].iloc[i]), tz=timezone.utc).strftime("%m-%d %H:%M"),
                "side": side,
                "entry": round(entry, 2 if entry > 5 else 4),
                "exit": round(exit_price, 2 if entry > 5 else 4),
                "outcome": outcome,
                "pnlPct": round(pnl_pct, 2),
                "reason": "Quét thanh khoản" if (swept_low or swept_high) else "Cắt sóng ADX",
            }
        )
        i = exit_idx + 1

    total = len(trades)
    wins = sum(1 for t in trades if t["outcome"] == "WIN")
    losses = total - wins
    winrate = round((wins / total) * 100.0, 1) if total else 0.0
    pf = round(gross_profit / gross_loss, 2) if gross_loss > 0 else (round(gross_profit, 2) if gross_profit > 0 else 0.0)
    net_pnl = round(equity - 100.0, 2)
    reliability = "Đủ độ tin cậy thống kê" if total >= 30 else "Mẫu nhỏ (< 30 lệnh) — chỉ tham khảo"

    return {
        "symbol": symbol,
        "timeframe": timeframe,
        "bars": len(df),
        "summary": {
            "totalTrades": total,
            "wins": wins,
            "losses": losses,
            "winratePct": winrate,
            "profitFactor": pf,
            "netPnlPct": net_pnl,
            "maxDrawdownPct": round(max_dd, 2),
            "rrTarget": "1:1.8",
            "reliability": reliability,
        },
        "trades": list(reversed(trades[-18:])),
    }
