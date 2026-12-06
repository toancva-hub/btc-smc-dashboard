"""v3.0 Quantitative SMC Engine: ADX Regime Filter, Hierarchical Timeframe Weights, Structural Entry/SL, and Risk-First Trade Plan."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import numpy as np
import pandas as pd
from smartmoneyconcepts import smc


def _ema(series: pd.Series, span: int) -> pd.Series:
    return series.ewm(span=span, adjust=False).mean()


def _rsi(close: pd.Series, period: int = 14) -> pd.Series:
    delta = close.diff()
    gain = delta.clip(lower=0.0)
    loss = -delta.clip(upper=0.0)
    avg_gain = gain.ewm(alpha=1 / period, min_periods=period, adjust=False).mean()
    avg_loss = loss.ewm(alpha=1 / period, min_periods=period, adjust=False).mean()
    rs = avg_gain / avg_loss.replace(0, np.nan)
    return (100.0 - (100.0 / (1.0 + rs))).fillna(50.0)


def _atr(df: pd.DataFrame, period: int = 14) -> pd.Series:
    high_low = df["high"] - df["low"]
    high_close = (df["high"] - df["close"].shift(1)).abs()
    low_close = (df["low"] - df["close"].shift(1)).abs()
    tr = pd.concat([high_low, high_close, low_close], axis=1).max(axis=1)
    return tr.ewm(alpha=1 / period, min_periods=1, adjust=False).mean()


def _adx(df: pd.DataFrame, period: int = 14) -> pd.Series:
    """Compute Wilder ADX(14) to distinguish Trending vs Sideway/Choppy regimes."""
    up_move = df["high"].diff()
    down_move = -df["low"].diff()
    plus_dm = np.where((up_move > down_move) & (up_move > 0), up_move, 0.0)
    minus_dm = np.where((down_move > up_move) & (down_move > 0), down_move, 0.0)

    atr = _atr(df, period).replace(0, np.nan)
    plus_di = 100.0 * pd.Series(plus_dm, index=df.index).ewm(alpha=1 / period, adjust=False).mean() / atr
    minus_di = 100.0 * pd.Series(minus_dm, index=df.index).ewm(alpha=1 / period, adjust=False).mean() / atr
    dx = (100.0 * (plus_di - minus_di).abs() / (plus_di + minus_di).replace(0, np.nan)).fillna(0.0)
    return dx.ewm(alpha=1 / period, adjust=False).mean().fillna(20.0)


def _fmt_price(val: float) -> float:
    return round(val, 4 if abs(val) < 5 else 2)


def _candles_payload(df: pd.DataFrame) -> List[Dict[str, Any]]:
    return [
        {
            "time": int(row.time),
            "open": _fmt_price(float(row.open)),
            "high": _fmt_price(float(row.high)),
            "low": _fmt_price(float(row.low)),
            "close": _fmt_price(float(row.close)),
            "volume": round(float(row.volume), 4),
        }
        for row in df.itertuples(index=False)
    ]


def compute_hms_microstructure(df: pd.DataFrame) -> Dict[str, Any]:
    """Panel 1: HMS - Holographic Microstructure (1D) with Order Blocks & Fair Value Gaps."""
    ohlc = df[["open", "high", "low", "close", "volume"]].copy()
    swing = smc.swing_highs_lows(ohlc, swing_length=5)
    bos_choch = smc.bos_choch(ohlc, swing, close_break=True)
    ob_df = smc.ob(ohlc, swing)
    fvg_df = smc.fvg(ohlc, join_consecutive=True)

    ema_fast = _ema(df["close"], 9)
    ema_mid = _ema(df["close"], 21)
    ema_slow = _ema(df["close"], 50)
    rsi = _rsi(df["close"], 14)

    order_blocks: List[Dict[str, Any]] = []
    if ob_df is not None and "OB" in ob_df.columns:
        for i in range(len(df)):
            ob_val = ob_df["OB"].iloc[i]
            mit = ob_df["MitigatedIndex"].iloc[i] if "MitigatedIndex" in ob_df.columns else np.nan
            if pd.notna(ob_val) and ob_val != 0 and (pd.isna(mit) or mit == 0):
                top = float(ob_df["Top"].iloc[i])
                bot = float(ob_df["Bottom"].iloc[i])
                order_blocks.append(
                    {
                        "side": "BULL" if ob_val == 1 else "BEAR",
                        "top": _fmt_price(top),
                        "bottom": _fmt_price(bot),
                        "mid": _fmt_price((top + bot) / 2.0),
                        "time": int(df["time"].iloc[i]),
                    }
                )
    order_blocks = order_blocks[-4:]

    fvgs: List[Dict[str, Any]] = []
    if fvg_df is not None and "FVG" in fvg_df.columns:
        for i in range(len(df)):
            fvg_val = fvg_df["FVG"].iloc[i]
            mit = fvg_df["MitigatedIndex"].iloc[i] if "MitigatedIndex" in fvg_df.columns else np.nan
            if pd.notna(fvg_val) and fvg_val != 0 and (pd.isna(mit) or mit == 0):
                top = float(fvg_df["Top"].iloc[i])
                bot = float(fvg_df["Bottom"].iloc[i])
                fvgs.append(
                    {
                        "side": "BULL" if fvg_val == 1 else "BEAR",
                        "top": _fmt_price(top),
                        "bottom": _fmt_price(bot),
                        "mid": _fmt_price((top + bot) / 2.0),
                        "time": int(df["time"].iloc[i]),
                    }
                )
    fvgs = fvgs[-4:]

    markers: List[Dict[str, Any]] = []
    for i in range(len(df)):
        hl = swing["HighLow"].iloc[i]
        if pd.notna(hl) and hl != 0:
            markers.append(
                {
                    "time": int(df["time"].iloc[i]),
                    "position": "aboveBar" if hl == 1 else "belowBar",
                    "color": "#ff4d94" if hl == 1 else "#00e5ff",
                    "shape": "circle",
                    "text": "H" if hl == 1 else "L",
                }
            )
        bos = bos_choch["BOS"].iloc[i]
        choch = bos_choch["CHOCH"].iloc[i]
        if pd.notna(bos) and bos != 0:
            markers.append(
                {
                    "time": int(df["time"].iloc[i]),
                    "position": "aboveBar" if bos == 1 else "belowBar",
                    "color": "#22c55e" if bos == 1 else "#ef4444",
                    "shape": "arrowUp" if bos == 1 else "arrowDown",
                    "text": "BOS",
                }
            )
        elif pd.notna(choch) and choch != 0:
            markers.append(
                {
                    "time": int(df["time"].iloc[i]),
                    "position": "aboveBar" if choch == 1 else "belowBar",
                    "color": "#a855f7",
                    "shape": "arrowUp" if choch == 1 else "arrowDown",
                    "text": "CHoCH",
                }
            )

    last_close = float(df["close"].iloc[-1])
    last_fast = float(ema_fast.iloc[-1])
    last_mid = float(ema_mid.iloc[-1])
    last_slow = float(ema_slow.iloc[-1])
    last_rsi = float(rsi.iloc[-1])

    flow = "BULLISH" if last_fast > last_mid * 1.002 else ("BEARISH" if last_fast < last_mid * 0.998 else "NEUTRAL")
    struct = "TREND UP" if last_mid > last_slow else ("TREND DOWN" if last_mid < last_slow else "RANGING")

    vol_ma = float(df["volume"].tail(20).mean())
    last_vol = float(df["volume"].iloc[-1])
    smart_money = ("ACCUM" if df["close"].iloc[-1] >= df["open"].iloc[-1] else "DISTRIB") if last_vol > vol_ma * 1.25 else "IDLE"

    atr_pct = float(_atr(df, 14).iloc[-1] / max(last_close, 1e-6) * 100.0)
    liquid = "HIGH" if atr_pct > 2.2 else ("MED" if atr_pct > 1.2 else "LOW")

    price_slope = float(df["close"].iloc[-1] - df["close"].iloc[-15]) if len(df) > 15 else 0.0
    rsi_slope = float(rsi.iloc[-1] - rsi.iloc[-15]) if len(df) > 15 else 0.0
    diverg = "BULL DIV" if (price_slope < 0 and rsi_slope > 3) else ("BEAR DIV" if (price_slope > 0 and rsi_slope < -3) else "NONE")

    score = (1 if flow == "BULLISH" else (-1 if flow == "BEARISH" else 0)) + (1 if struct == "TREND UP" else (-1 if struct == "TREND DOWN" else 0))
    bias = "BULL" if score > 0 else ("BEAR" if score < 0 else "NEUTRAL")

    return {
        "title": "HMS - Holographic Microstructure",
        "timeframe": "1D",
        "candles": _candles_payload(df),
        "waves": {
            "fast": [{"time": int(t), "value": _fmt_price(float(v))} for t, v in zip(df["time"], ema_fast)],
            "mid": [{"time": int(t), "value": _fmt_price(float(v))} for t, v in zip(df["time"], ema_mid)],
            "slow": [{"time": int(t), "value": _fmt_price(float(v))} for t, v in zip(df["time"], ema_slow)],
        },
        "orderBlocks": order_blocks,
        "fvgs": fvgs,
        "markers": markers[-24:],
        "hud": {
            "flow": flow,
            "struct": struct,
            "smartMoney": smart_money,
            "liquid": liquid,
            "diverg": diverg,
            "rsi": round(last_rsi, 1),
            "obCount": len(order_blocks),
            "fvgCount": len(fvgs),
        },
        "bias": bias,
    }


def compute_liquidity_contour(df: pd.DataFrame) -> Dict[str, Any]:
    """Panel 2: Liquidity Contour Map (5m) backed by smartmoneyconcepts."""
    ohlc = df[["open", "high", "low", "close", "volume"]].copy()
    swing = smc.swing_highs_lows(ohlc, swing_length=5)
    liq = smc.liquidity(ohlc, swing, range_percent=0.015)
    atr_series = _atr(df, 14)
    last_atr = max(float(atr_series.iloc[-1]), 1e-6)
    last_close = float(df["close"].iloc[-1])

    zones: List[Dict[str, Any]] = []
    sweeps: List[Dict[str, Any]] = []
    buckets = {"lt1": {"highs": 0, "lows": 0}, "1to3": {"highs": 0, "lows": 0}, "3to5": {"highs": 0, "lows": 0}}
    pivots_count = live_pools = swept_pools = 0

    for i in range(len(df)):
        hl = swing["HighLow"].iloc[i]
        lvl = swing["Level"].iloc[i]
        if pd.isna(hl) or hl == 0 or pd.isna(lvl):
            continue
        pivots_count += 1
        lvl_f = float(lvl)
        side = "HIGH" if hl == 1 else "LOW"
        dist_atr = abs(lvl_f - last_close) / last_atr

        if dist_atr < 1.0:
            buckets["lt1"]["highs" if side == "HIGH" else "lows"] += 1
        elif dist_atr < 3.0:
            buckets["1to3"]["highs" if side == "HIGH" else "lows"] += 1
        elif dist_atr <= 5.0:
            buckets["3to5"]["highs" if side == "HIGH" else "lows"] += 1

        subsequent = df.iloc[i + 1 :]
        swept_mask = subsequent["high"] > lvl_f if side == "HIGH" else subsequent["low"] < lvl_f
        is_swept = bool(swept_mask.any()) if len(subsequent) > 0 else False

        if is_swept:
            swept_pools += 1
            sweep_idx = swept_mask.idxmax()
            sweeps.append({"time": int(df.loc[sweep_idx, "time"]), "side": side, "price": _fmt_price(lvl_f), "type": "SWEEP"})
        else:
            live_pools += 1

        strength = int(max(20, min(95, round(100 - dist_atr * 14))))
        zones.append({"price": _fmt_price(lvl_f), "side": side, "swept": is_swept, "distAtr": round(dist_atr, 2), "strength": strength, "time": int(df["time"].iloc[i])})

    smc_pools = int(liq["Liquidity"].notna().sum()) if "Liquidity" in liq.columns else 0
    zones_sorted = sorted(zones, key=lambda z: (z["swept"], z["distAtr"]))[:10]
    recent_sweeps = sorted(sweeps, key=lambda s: s["time"])[-5:]
    bull_sweeps = sum(1 for s in recent_sweeps if s["side"] == "LOW")
    bear_sweeps = sum(1 for s in recent_sweeps if s["side"] == "HIGH")
    bias = "BULL" if bull_sweeps > bear_sweeps else ("BEAR" if bear_sweeps > bull_sweeps else "NEUTRAL")

    return {
        "title": "Liq Contour Map",
        "timeframe": "5m",
        "candles": _candles_payload(df),
        "zones": zones_sorted,
        "recentSweeps": recent_sweeps,
        "hud": {
            "totalZones": len(zones),
            "pivots": pivots_count,
            "smcPools": smc_pools,
            "livePools": live_pools,
            "sweptPools": swept_pools,
            "atr": _fmt_price(last_atr),
            "buckets": buckets,
        },
        "bias": bias,
    }


def compute_market_waves(df_1h: pd.DataFrame, mtf_dfs: Dict[str, pd.DataFrame]) -> Dict[str, Any]:
    """Panel 3: Market Waves Pro (1h) + ADX Regime Filter + MTF Screener."""
    ema_mid = _ema(df_1h["close"], 20)
    atr = _atr(df_1h, 14)
    adx = _adx(df_1h, 14)
    upper = ema_mid + atr * 1.6
    lower = ema_mid - atr * 1.6
    rsi = _rsi(df_1h["close"], 14)

    last_close = float(df_1h["close"].iloc[-1])
    last_mid = float(ema_mid.iloc[-1])
    last_atr = float(atr.iloc[-1])
    last_rsi = float(rsi.iloc[-1])
    last_adx = float(adx.iloc[-1])

    # Structural swing high/low over last 20 1h bars for real SL placement
    swing_high_20 = float(df_1h["high"].tail(20).max())
    swing_low_20 = float(df_1h["low"].tail(20).min())

    rets = np.log(df_1h["close"] / df_1h["close"].shift(1)).dropna()
    volatility_pct = float(rets.tail(48).std() * np.sqrt(24 * 365) * 100.0) if len(rets) > 10 else 35.0
    atr_ratio = last_atr / max(last_close, 1e-6)
    consolidation = round(max(0.5, min(9.8, 10.0 - atr_ratio * 350.0)), 1)

    slope = (float(ema_mid.iloc[-1]) - float(ema_mid.iloc[-10])) / max(last_atr, 1e-6) if len(ema_mid) > 10 else 0.0
    trend_score = int(max(0, min(10, round(5 + slope * 1.8))))
    pressure = int(max(0, min(10, round(last_rsi / 10.0))))

    regime = "SIDEWAY" if last_adx < 18.0 else ("STRONG_TREND" if last_adx >= 28.0 else "TRENDING")

    if regime == "SIDEWAY":
        wave_rating = "Neutral"
        bias = "NEUTRAL"
    elif trend_score >= 7 and last_close > last_mid:
        wave_rating = "Strong Buy"
        bias = "BULL"
    elif trend_score >= 6:
        wave_rating = "Buy"
        bias = "BULL"
    elif trend_score <= 3 and last_close < last_mid:
        wave_rating = "Strong Sell"
        bias = "BEAR"
    elif trend_score <= 4:
        wave_rating = "Sell"
        bias = "BEAR"
    else:
        wave_rating = "Neutral"
        bias = "NEUTRAL"

    mtf_screener: List[Dict[str, Any]] = []
    for tf in ["5m", "15m", "1h", "4h", "1D"]:
        tdf = mtf_dfs.get(tf, df_1h)
        e9 = float(_ema(tdf["close"], 9).iloc[-1])
        e21 = float(_ema(tdf["close"], 21).iloc[-1])
        r = float(_rsi(tdf["close"], 14).iloc[-1])
        mtf_screener.append({"tf": tf, "trend": "+" if e9 >= e21 else "-", "reversal": "OB" if r > 68 else ("OS" if r < 32 else "-"), "rsi": round(r, 1)})

    return {
        "title": "Market Waves Pro",
        "timeframe": "1h",
        "candles": _candles_payload(df_1h),
        "bands": {
            "upper": [{"time": int(t), "value": _fmt_price(float(v))} for t, v in zip(df_1h["time"], upper)],
            "mid": [{"time": int(t), "value": _fmt_price(float(v))} for t, v in zip(df_1h["time"], ema_mid)],
            "lower": [{"time": int(t), "value": _fmt_price(float(v))} for t, v in zip(df_1h["time"], lower)],
        },
        "levels": {
            "atr": _fmt_price(last_atr),
            "swingHigh20": _fmt_price(swing_high_20),
            "swingLow20": _fmt_price(swing_low_20),
            "tp1": _fmt_price(last_close + last_atr * 2.0),
            "tp2": _fmt_price(last_close + last_atr * 3.2),
            "sl": _fmt_price(last_close - last_atr * 1.2),
        },
        "hud": {
            "volatility": round(volatility_pct, 2),
            "consolidation": consolidation,
            "waveRating": wave_rating,
            "trendScore": trend_score,
            "pressure": pressure,
            "rsi": round(last_rsi, 1),
            "adx": round(last_adx, 1),
            "regime": regime,
        },
        "mtf": mtf_screener,
        "bias": bias,
    }


def build_signal_engine(
    symbol: str,
    hms: Dict[str, Any],
    liq: Dict[str, Any],
    waves: Dict[str, Any],
    derivatives: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Panel 4: Hierarchical Confluence (1D=40, 1h=30, OB/FVG=15, 5m=10, Deriv=5) + ADX Sideway Gate + Structural Entry/SL."""
    derivatives = derivatives or {"fundingRatePct": 0.0, "longShortRatio": 1.0, "sentiment": "BALANCED", "edge": "NEUTRAL"}
    logs: List[Dict[str, Any]] = []
    now_str = datetime.now(timezone.utc).strftime("%H:%M")

    for sw in liq["recentSweeps"]:
        ts = datetime.fromtimestamp(sw["time"], tz=timezone.utc).strftime("%H:%M")
        logs.append({"time": ts, "tag": "SWEEP", "message": f"Quét {'ĐỈNH' if sw['side'] == 'HIGH' else 'ĐÁY'} {sw['price']:,.2f}", "source": "5 phút", "severity": "bull" if sw["side"] == "LOW" else "bear"})

    last_price = float(waves["candles"][-1]["close"])
    adx_val = float(waves["hud"]["adx"])
    regime = waves["hud"]["regime"]

    logs.append({"time": now_str, "tag": "SCAN", "message": f"1g {last_price:,.2f} · ADX {adx_val} ({'Đi ngang' if regime == 'SIDEWAY' else 'Có xu hướng'}) · RSI {waves['hud']['rsi']}", "source": "1 giờ", "severity": "bull" if waves["bias"] == "BULL" else ("bear" if waves["bias"] == "BEAR" else "info")})
    logs.append({"time": now_str, "tag": "STRUCT", "message": f"1N {hms['hud']['struct']} · OB:{hms['hud']['obCount']} FVG:{hms['hud']['fvgCount']}", "source": "1 ngày", "severity": "bull" if hms["bias"] == "BULL" else ("bear" if hms["bias"] == "BEAR" else "info")})

    # Hierarchical Weighted Confluence (max 100): 1D=40, 1h+MTF=30, OB/FVG=15, 5m=10, Deriv=5
    bull_pts = 0
    bear_pts = 0

    if hms["bias"] == "BULL":
        bull_pts += 40
    elif hms["bias"] == "BEAR":
        bear_pts += 40

    mtf_bull = sum(1 for m in waves["mtf"] if m["trend"] == "+")
    mtf_bear = 5 - mtf_bull
    if waves["bias"] == "BULL":
        bull_pts += 20 + mtf_bull * 2
    elif waves["bias"] == "BEAR":
        bear_pts += 20 + mtf_bear * 2
    else:
        bull_pts += mtf_bull * 2
        bear_pts += mtf_bear * 2

    bull_smc = sum(1 for x in hms.get("orderBlocks", []) + hms.get("fvgs", []) if x["side"] == "BULL")
    bear_smc = sum(1 for x in hms.get("orderBlocks", []) + hms.get("fvgs", []) if x["side"] == "BEAR")
    if bull_smc > bear_smc:
        bull_pts += 15
    elif bear_smc > bull_smc:
        bear_pts += 15
    elif bull_smc > 0:
        bull_pts += 7
        bear_pts += 7

    if liq["bias"] == "BULL":
        bull_pts += 10
    elif liq["bias"] == "BEAR":
        bear_pts += 10

    if derivatives.get("edge") == "BULL":
        bull_pts += 5
    elif derivatives.get("edge") == "BEAR":
        bear_pts += 5
    else:
        bull_pts += 2
        bear_pts += 2

    # ADX Sideway Gate & HTF conflict warning
    warnings: List[str] = []
    if regime == "SIDEWAY":
        bull_pts = int(bull_pts * 0.6)
        bear_pts = int(bear_pts * 0.6)
        warnings.append(f"Thị trường đang đi ngang (ADX {adx_val} < 18) — nên đứng ngoài.")
    if hms["bias"] in ("BULL", "BEAR") and waves["bias"] in ("BULL", "BEAR") and hms["bias"] != waves["bias"]:
        warnings.append("Khung 1 Giờ đang ngược xu hướng lớn 1 Ngày — chỉ đánh hồi ngắn hoặc chờ đồng pha.")

    biases = [hms["bias"], liq["bias"], waves["bias"]]
    bull_count = biases.count("BULL")
    bear_count = biases.count("BEAR")
    all_three_agree = (bull_count == 3 or bear_count == 3) and regime != "SIDEWAY"

    if bull_pts >= bear_pts:
        dominant = "BULL"
        weighted_score = min(100, bull_pts)
    else:
        dominant = "BEAR"
        weighted_score = min(100, bear_pts)

    if regime == "SIDEWAY":
        direction = "SIDEWAY"
    elif all_three_agree:
        direction = "BULL" if bull_count == 3 else "BEAR"
    elif bull_pts - bear_pts >= 20:
        direction = "LEAN BULL"
    elif bear_pts - bull_pts >= 20:
        direction = "LEAN BEAR"
    else:
        direction = "MIXED"

    # Structural Entry (prefer nearby OB/FVG) & Structural SL (Swing High/Low + ATR buffer)
    atr_1h = max(float(waves["levels"]["atr"]), last_price * 0.004)
    plan_dir = dominant if (weighted_score >= 60 and regime != "SIDEWAY") else "NEUTRAL"

    entry = _fmt_price(last_price)
    entry_type = "Giá thị trường (nên chia 2 lệnh)"
    candidate_zones = [z for z in (hms.get("orderBlocks", []) + hms.get("fvgs", [])) if z["side"] == dominant]
    for z in candidate_zones:
        dist_pct = abs(z["mid"] - last_price) / max(last_price, 1e-6) * 100.0
        if 0.2 <= dist_pct <= 3.0:
            if (dominant == "BULL" and z["mid"] < last_price) or (dominant == "BEAR" and z["mid"] > last_price):
                entry = _fmt_price(z["mid"])
                entry_type = f"Lệnh chờ Limit tại vùng OB/FVG ({entry})"
                break

    swing_hi = float(waves["levels"]["swingHigh20"])
    swing_lo = float(waves["levels"]["swingLow20"])

    if plan_dir == "BEAR":
        raw_sl = swing_hi + atr_1h * 0.35
        # Clamp SL distance between 0.9*ATR and 2.6*ATR for realistic risk control
        sl_dist = max(atr_1h * 0.9, min(atr_1h * 2.6, raw_sl - entry))
        sl = _fmt_price(entry + sl_dist)
        tp1 = _fmt_price(entry - sl_dist * 1.8)
        tp2 = _fmt_price(entry - sl_dist * 3.0)
    else:
        raw_sl = swing_lo - atr_1h * 0.35
        sl_dist = max(atr_1h * 0.9, min(atr_1h * 2.6, entry - raw_sl))
        sl = _fmt_price(entry - sl_dist)
        tp1 = _fmt_price(entry + sl_dist * 1.8)
        tp2 = _fmt_price(entry + sl_dist * 3.0)

    # Sync chart levels with structural plan
    waves["levels"]["sl"] = sl
    waves["levels"]["tp1"] = tp1
    waves["levels"]["tp2"] = tp2

    risk = max(abs(entry - sl), 1e-6)
    sl_pct = round((risk / max(entry, 1e-6)) * 100.0, 2)
    rr1 = round(abs(tp1 - entry) / risk, 2)
    rr2 = round(abs(tp2 - entry) / risk, 2)

    if regime == "SIDEWAY":
        quality = "Đứng ngoài (Đi ngang)"
    elif weighted_score >= 82:
        quality = "Rất cao (Ưu tiên)"
    elif weighted_score >= 68:
        quality = "Khá (Chờ xác nhận)"
    elif weighted_score >= 55:
        quality = "Trung bình (Giảm vol)"
    else:
        quality = "Yếu (Đứng ngoài)"

    if all_three_agree or weighted_score >= 82:
        logs.append({"time": now_str, "tag": "ALERT", "message": f"ĐỒNG THUẬN {weighted_score}/100 ({quality}) · {symbol}", "source": "hợp lưu", "severity": "alert"})

    return {
        "symbol": symbol,
        "logs": logs[-12:],
        "confluence": {
            "allThreeAgree": all_three_agree,
            "direction": direction,
            "score": weighted_score,
            "bullScore": min(100, bull_pts),
            "bearScore": min(100, bear_pts),
            "bullCount": bull_count,
            "bearCount": bear_count,
            "hmsBias": hms["bias"],
            "liqBias": liq["bias"],
            "wavesBias": waves["bias"],
            "waveTrend1h": waves["bias"],
            "trendScore1h": waves["hud"]["trendScore"],
            "pressure1h": waves["hud"]["pressure"],
            "adx": round(adx_val, 1),
            "regime": regime,
            "warnings": warnings,
        },
        "tradePlan": {
            "direction": plan_dir,
            "grade": quality,
            "entry": entry,
            "entryType": entry_type,
            "sl": sl,
            "slPct": sl_pct,
            "tp1": tp1,
            "tp2": tp2,
            "rr1": f"1:{rr1}",
            "rr2": f"1:{rr2}",
        },
    }
