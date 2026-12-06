"""Telegram & Discord alert notifier for high-confluence SMC signals."""

from __future__ import annotations

import os
from typing import Any, Dict

import httpx

from storage import get_settings


def _get_cred(settings: Dict[str, str], key: str, env_name: str) -> str:
    return (settings.get(key) or os.getenv(env_name, "")).strip()


def format_alert_text(symbol: str, plan: Dict[str, Any], score: int, reason: str = "") -> str:
    emoji = "🟢 MUA (LONG)" if plan.get("direction") == "BULL" else ("🔴 BÁN (SHORT)" if plan.get("direction") == "BEAR" else "⚪ CHỜ")
    lines = [
        "⚡ **BÁO ĐỘNG ĐỒNG THUẬN SMC**",
        f"Cặp tiền: `{symbol}` · **{emoji}**",
        f"Điểm hợp lưu: **{score}/100** (Hạng {plan.get('grade', 'B')})",
        f"Điểm vào: `{plan.get('entry')}` | Cắt lỗ (SL): `{plan.get('sl')}`",
        f"Chốt lời 1: `{plan.get('tp1')}` (R:R {plan.get('rr1')}) | Chốt lời 2: `{plan.get('tp2')}` (R:R {plan.get('rr2')})",
    ]
    if reason:
        lines.append(f"Ghi chú: {reason}")
    return "\n".join(lines)


async def send_alert(text: str) -> Dict[str, Any]:
    """Send notification to configured Telegram and/or Discord endpoints."""
    settings = get_settings()
    tg_token = _get_cred(settings, "telegram_bot_token", "TELEGRAM_BOT_TOKEN")
    tg_chat = _get_cred(settings, "telegram_chat_id", "TELEGRAM_CHAT_ID")
    discord_url = _get_cred(settings, "discord_webhook_url", "DISCORD_WEBHOOK_URL")

    results: Dict[str, Any] = {"telegram": "skipped", "discord": "skipped"}

    async with httpx.AsyncClient(timeout=8.0) as client:
        if tg_token and tg_chat:
            try:
                r = await client.post(
                    f"https://api.telegram.org/bot{tg_token}/sendMessage",
                    json={"chat_id": tg_chat, "text": text, "parse_mode": "Markdown"},
                )
                results["telegram"] = "sent" if r.status_code == 200 else f"error:{r.status_code}"
            except Exception as exc:
                results["telegram"] = f"error:{exc}"

        if discord_url:
            try:
                r = await client.post(discord_url, json={"content": text})
                results["discord"] = "sent" if r.status_code in (200, 204) else f"error:{r.status_code}"
            except Exception as exc:
                results["discord"] = f"error:{exc}"

    return results
