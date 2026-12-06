"""AI Trade Plan Copilot: uses Gemini or OpenAI when configured, with a built-in Quant Copilot fallback."""

from __future__ import annotations

import os
from typing import Any, Dict

import httpx

from storage import get_settings


def _build_prompt(snapshot: Dict[str, Any]) -> str:
    sym = snapshot["symbol"]
    price = snapshot["price"]
    hms = snapshot["hms"]
    liq = snapshot["liq"]
    waves = snapshot["waves"]
    deriv = snapshot.get("derivatives", {})
    conf = snapshot["engine"]["confluence"]
    plan = snapshot["engine"]["tradePlan"]

    return (
        f"Bạn là chuyên gia phân tích kỹ thuật SMC/ICT crypto. Hãy đọc nhanh dữ liệu live dưới đây cho {sym} (giá {price}) "
        f"và trả lời NGẮN GỌN bằng tiếng Việt (tối đa 180 từ) theo đúng 4 mục:\n"
        f"1. Bối cảnh thị trường\n2. Kịch bản ưu tiên\n3. Kế hoạch vào lệnh & R:R\n4. Điều kiện hủy kèo & Rủi ro\n\n"
        f"- HMS 1D: bias={hms['bias']}, flow={hms['hud']['flow']}, struct={hms['hud']['struct']}, diverg={hms['hud']['diverg']}, "
        f"OB active={len(hms.get('orderBlocks', []))}, FVG active={len(hms.get('fvgs', []))}\n"
        f"- Liq Contour 5m: bias={liq['bias']}, livePools={liq['hud']['livePools']}, sweptPools={liq['hud']['sweptPools']}, ATR={liq['hud']['atr']}\n"
        f"- Market Waves 1h: bias={waves['bias']}, rating={waves['hud']['waveRating']}, trendScore={waves['hud']['trendScore']}/10, RSI={waves['hud']['rsi']}\n"
        f"- Derivatives: funding={deriv.get('fundingRatePct', 0)}%, L/S={deriv.get('longShortRatio', 1.0)}, sentiment={deriv.get('sentiment', 'BALANCED')}\n"
        f"- Confluence Score: {conf['score']}/100 ({conf['direction']}), Grade={plan['grade']}, Entry={plan['entry']}, SL={plan['sl']}, TP1={plan['tp1']} (R:R {plan['rr1']}), TP2={plan['tp2']}."
    )


def _quant_copilot_fallback(snapshot: Dict[str, Any]) -> str:
    """Zero-API-key deterministic Vietnamese trade plan generator."""
    sym = snapshot["symbol"]
    price = snapshot["price"]
    hms = snapshot["hms"]
    liq = snapshot["liq"]
    waves = snapshot["waves"]
    deriv = snapshot.get("derivatives", {})
    conf = snapshot["engine"]["confluence"]
    plan = snapshot["engine"]["tradePlan"]

    obs = hms.get("orderBlocks", [])
    fvgs = hms.get("fvgs", [])
    dir_vn = "MUA (LONG)" if plan["direction"] == "BULL" else ("BÁN (SHORT)" if plan["direction"] == "BEAR" else "ĐỨNG NGOÀI / CHỜ")

    ob_note = (
        f"Có {len(obs)} vùng Order Block & {len(fvgs)} vùng FVG chưa lấp trên khung 1D cần chú ý phản ứng giá."
        if (obs or fvgs)
        else "Chưa có cụm OB/FVG lớn sát giá hiện tại trên khung 1D."
    )

    funding_pct = deriv.get("fundingRatePct", 0)
    ls_ratio = deriv.get("longShortRatio", 1.0)
    deriv_note = f"Funding {funding_pct}% · L/S Ratio {ls_ratio} ({deriv.get('sentiment', 'BALANCED')})."

    if conf["score"] >= 72:
        stance = f"Tín hiệu đồng thuận cao ({conf['score']}/100 · Hạng {plan['grade']}), ưu tiên kịch bản **{dir_vn}**."
    elif conf["score"] >= 55:
        stance = f"Tín hiệu nghiêng về **{dir_vn}** ({conf['score']}/100 · Hạng {plan['grade']}), nên chờ hồi về vùng thanh khoản đẹp rồi mới vào."
    else:
        stance = f"Các khung giờ đang phân kỳ ({conf['score']}/100 · Hạng {plan['grade']}), **nên đứng ngoài quan sát** hoặc giảm khối lượng."

    return (
        f"1) Bối cảnh {sym} @ ${price:,.2f}:\n"
        f"• Khung 1D (HMS): {hms['hud']['struct']} / Flow {hms['hud']['flow']} (RSI {hms['hud']['rsi']}). {ob_note}\n"
        f"• Khung 5m (Liq): {liq['hud']['livePools']} vùng thanh khoản sống vs {liq['hud']['sweptPools']} vùng đã quét.\n"
        f"• Khung 1h (Waves): {waves['hud']['waveRating']} (TrendScore {waves['hud']['trendScore']}/10, RSI {waves['hud']['rsi']}).\n"
        f"• Dòng tiền Futures: {deriv_note}\n\n"
        f"2) Kịch bản ưu tiên:\n"
        f"• {stance}\n\n"
        f"3) Kế hoạch tham khảo ({dir_vn}):\n"
        f"• Entry: {plan['entry']} | SL: {plan['sl']}\n"
        f"• TP1: {plan['tp1']} (R:R {plan['rr1']}) | TP2: {plan['tp2']} (R:R {plan['rr2']})\n\n"
        f"4) Điều kiện hủy kèo & Rủi ro:\n"
        f"• Hủy kịch bản nếu nến 1h đóng cửa vượt qua mốc SL ({plan['sl']}) hoặc Funding đảo chiều cực đoan. Quản lý vốn tối đa 1–2% tài khoản/lệnh."
    )


async def generate_ai_analysis(snapshot: Dict[str, Any]) -> Dict[str, Any]:
    """Generate Vietnamese trade plan using Gemini, OpenAI, or built-in Quant Copilot."""
    settings = get_settings()
    gemini_key = (settings.get("gemini_api_key") or os.getenv("GEMINI_API_KEY", "")).strip()
    openai_key = (settings.get("openai_api_key") or os.getenv("OPENAI_API_KEY", "")).strip()
    prompt = _build_prompt(snapshot)

    if gemini_key:
        try:
            async with httpx.AsyncClient(timeout=18.0) as client:
                url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={gemini_key}"
                r = await client.post(url, json={"contents": [{"parts": [{"text": prompt}]}]})
                if r.status_code == 200:
                    data = r.json()
                    text = data["candidates"][0]["content"]["parts"][0]["text"]
                    return {"engine": "Gemini 2.5 Flash", "analysis": text}
        except Exception:
            pass

    if openai_key:
        try:
            async with httpx.AsyncClient(timeout=18.0) as client:
                r = await client.post(
                    "https://api.openai.com/v1/chat/completions",
                    headers={"Authorization": f"Bearer {openai_key}"},
                    json={
                        "model": "gpt-4o-mini",
                        "messages": [{"role": "user", "content": prompt}],
                        "temperature": 0.3,
                    },
                )
                if r.status_code == 200:
                    text = r.json()["choices"][0]["message"]["content"]
                    return {"engine": "OpenAI GPT-4o-mini", "analysis": text}
        except Exception:
            pass

    return {
        "engine": "Built-in Quant Copilot (Free)",
        "analysis": _quant_copilot_fallback(snapshot),
    }
