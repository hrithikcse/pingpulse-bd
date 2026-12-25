import asyncio
import html
import logging
import smtplib
import ssl
from dataclasses import dataclass
from datetime import datetime, timezone
from email.message import EmailMessage
from typing import Optional
from zoneinfo import ZoneInfo

import httpx

from .config import settings
from .diagnosis import CAUSES, OK
from .settings_store import AlertConfig, load_alert_config

logger = logging.getLogger("pingpulse.alerts")


@dataclass
class AlertEvent:
    kind: str  # "down" | "recovered"
    monitor_id: int
    monitor_name: str
    url: str
    reason: Optional[str]
    started_at: Optional[datetime]
    resolved_at: Optional[datetime] = None
    consecutive_failures: int = 0
    status_code: Optional[int] = None
    latency_ms: Optional[float] = None


@dataclass
class AreaAlert:
    area_name: str
    cause: str
    previous: str
    evidence: str
    started_at: datetime
    resolved_at: Optional[datetime]
    behind: list[str]


def _tz():
    try:
        return ZoneInfo(settings.alert_timezone)
    except Exception:  # noqa: BLE001
        return timezone.utc


def fmt_time(value: Optional[datetime]) -> str:
    if value is None:
        return "—"
    local = value.replace(tzinfo=timezone.utc).astimezone(_tz())
    return local.strftime("%d %b %Y, %I:%M:%S %p %Z")


def fmt_duration(seconds: float) -> str:
    seconds = max(0, int(round(seconds)))
    days, rem = divmod(seconds, 86400)
    hours, rem = divmod(rem, 3600)
    minutes, secs = divmod(rem, 60)
    parts = []
    if days:
        parts.append(f"{days}d")
    if hours:
        parts.append(f"{hours}h")
    if minutes:
        parts.append(f"{minutes}m")
    if secs or not parts:
        parts.append(f"{secs}s")
    return " ".join(parts[:3])


def build_messages(event: AlertEvent) -> tuple[str, str, str]:
    """Returns (telegram_html, email_subject, plain_text)."""
    e = html.escape
    link = f"{settings.public_app_url}/monitors/{event.monitor_id}"

    if event.kind == "down":
        tg = (
            f"🔴 <b>DOWN: {e(event.monitor_name)}</b>\n\n"
            f"<b>URL:</b> {e(event.url)}\n"
            f"<b>Reason:</b> {e(event.reason or 'Unknown error')}\n"
            f"<b>Failed checks:</b> {event.consecutive_failures} in a row\n"
            f"<b>Down since:</b> {e(fmt_time(event.started_at))}\n\n"
            f'<a href="{e(link)}">Open dashboard</a>'
        )
        subject = f"[PingPulse BD] DOWN: {event.monitor_name}"
        plain = (
            f"DOWN: {event.monitor_name}\n\nURL: {event.url}\n"
            f"Reason: {event.reason or 'Unknown error'}\n"
            f"Failed checks: {event.consecutive_failures} in a row\n"
            f"Down since: {fmt_time(event.started_at)}\n\nDashboard: {link}\n"
        )
        return tg, subject, plain

    downtime = ""
    if event.started_at and event.resolved_at:
        downtime = fmt_duration((event.resolved_at - event.started_at).total_seconds())
    latency = f"{event.latency_ms:.0f} ms" if event.latency_ms is not None else "—"
    tg = (
        f"🟢 <b>RECOVERED: {e(event.monitor_name)}</b>\n\n"
        f"<b>URL:</b> {e(event.url)}\n"
        f"<b>Downtime:</b> {e(downtime or '—')}\n"
        f"<b>Original issue:</b> {e(event.reason or '—')}\n"
        f"<b>Current latency:</b> {latency}\n"
        f"<b>Back online at:</b> {e(fmt_time(event.resolved_at))}\n\n"
        f'<a href="{e(link)}">Open dashboard</a>'
    )
    subject = f"[PingPulse BD] RECOVERED: {event.monitor_name}"
    plain = (
        f"RECOVERED: {event.monitor_name}\n\nURL: {event.url}\n"
        f"Downtime: {downtime or '—'}\nOriginal issue: {event.reason or '—'}\n"
        f"Current latency: {latency}\nBack online at: {fmt_time(event.resolved_at)}\n\n"
        f"Dashboard: {link}\n"
    )
    return tg, subject, plain


def build_area_messages(alert: AreaAlert) -> tuple[str, str, str]:
    """Returns (telegram_html, email_subject, plain_text)."""
    if alert.cause == OK:
        downtime = fmt_duration((alert.resolved_at - alert.started_at).total_seconds())
        title = f"{alert.area_name}: back to normal"
        lines = [f"Was: {CAUSES[alert.previous].label}", f"Downtime: {downtime}"]
        icon = "🟢"
    else:
        info = CAUSES[alert.cause]
        title = f"{alert.area_name}: {info.label}"
        lines = [info.action_bn, info.action, "", f"Why: {alert.evidence}", f"Since: {fmt_time(alert.started_at)}"]
        if alert.behind:
            lines.append(f"Areas behind it: {', '.join(alert.behind)}")
        icon = "🔴"
    body = "\n".join(lines)
    telegram = f"{icon} <b>{html.escape(title)}</b>\n\n{html.escape(body)}"
    return telegram, f"[PingPulse BD] {title}", f"{title}\n\n{body}\n"


async def send_telegram(token: str, chat_id: str, text: str) -> tuple[bool, str]:
    if not token:
        return False, "Telegram bot token is not configured"
    if not chat_id:
        return False, "Telegram chat ID is not configured"
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.post(
                f"https://api.telegram.org/bot{token}/sendMessage",
                json={
                    "chat_id": chat_id,
                    "text": text,
                    "parse_mode": "HTML",
                    "disable_web_page_preview": True,
                },
            )
        try:
            data = response.json()
        except ValueError:
            data = {}
        if response.status_code == 200 and data.get("ok"):
            return True, "Delivered to Telegram"
        description = data.get("description") or f"HTTP {response.status_code}"
        hint = ""
        if "chat not found" in description.lower():
            hint = " — open your bot in Telegram and press Start first, then re-check the chat ID"
        elif response.status_code == 401:
            hint = " — the bot token is wrong"
        return False, f"Telegram API error: {description}{hint}"
    except httpx.HTTPError as exc:
        return False, f"Could not reach Telegram ({type(exc).__name__})"


def _send_email_sync(cfg: AlertConfig, subject: str, body: str) -> None:
    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = cfg.smtp_from
    message["To"] = cfg.email_to
    message.set_content(body)
    context = ssl.create_default_context()
    if cfg.smtp_port == 465:
        with smtplib.SMTP_SSL(cfg.smtp_host, cfg.smtp_port, context=context, timeout=15) as smtp:
            if cfg.smtp_user:
                smtp.login(cfg.smtp_user, cfg.smtp_password)
            smtp.send_message(message)
    else:
        with smtplib.SMTP(cfg.smtp_host, cfg.smtp_port, timeout=15) as smtp:
            if cfg.smtp_use_tls:
                smtp.starttls(context=context)
            if cfg.smtp_user:
                smtp.login(cfg.smtp_user, cfg.smtp_password)
            smtp.send_message(message)


async def send_email(cfg: AlertConfig, subject: str, body: str) -> tuple[bool, str]:
    if not cfg.smtp_host:
        return False, "Email not configured (SMTP_HOST missing in .env) — optional"
    if not cfg.email_to:
        return False, "No alert email address set"
    if not cfg.smtp_from:
        return False, "SMTP_FROM / SMTP_USER missing in .env"
    try:
        await asyncio.to_thread(_send_email_sync, cfg, subject, body)
        return True, f"Email sent to {cfg.email_to}"
    except (smtplib.SMTPException, OSError) as exc:
        return False, f"Email failed: {exc}"


async def dispatch_alert(event: AlertEvent) -> None:
    await _deliver(*build_messages(event), label=f"{event.monitor_name} {event.kind}")


async def dispatch_area_alert(alert: AreaAlert) -> None:
    await _deliver(*build_area_messages(alert), label=f"{alert.area_name} {alert.cause}")


async def _deliver(tg_text: str, subject: str, plain: str, label: str) -> None:
    cfg = await asyncio.to_thread(load_alert_config)

    jobs = []
    names = []
    if cfg.telegram_bot_token and cfg.telegram_chat_id:
        jobs.append(send_telegram(cfg.telegram_bot_token, cfg.telegram_chat_id, tg_text))
        names.append("telegram")
    if cfg.smtp_host and cfg.email_to:
        jobs.append(send_email(cfg, subject, plain))
        names.append("email")

    if not jobs:
        logger.warning("No alert channel configured — alert '%s' not sent", label)
        return

    results = await asyncio.gather(*jobs, return_exceptions=True)
    for name, result in zip(names, results):
        if isinstance(result, BaseException):
            logger.error("%s alert crashed: %s", name, result)
        elif not result[0]:
            logger.error("%s alert failed: %s", name, result[1])
        else:
            logger.info("%s alert sent: %s", name, label)


async def send_test_alert() -> dict:
    cfg = await asyncio.to_thread(load_alert_config)
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    tg_text = (
        "✅ <b>PingPulse BD — Test Alert</b>\n\n"
        "Your Telegram alerts are working. You will get a message here when a monitor "
        f"goes DOWN ({settings.failure_threshold} failed checks in a row) and when it RECOVERS.\n\n"
        f"<i>Sent at {html.escape(fmt_time(now))}</i>"
    )
    plain = (
        "PingPulse BD — Test Alert\n\nYour email alerts are working.\n"
        f"Sent at {fmt_time(now)}\n"
    )
    tg_ok, tg_detail = await send_telegram(cfg.telegram_bot_token, cfg.telegram_chat_id, tg_text)
    em_ok, em_detail = await send_email(cfg, "[PingPulse BD] Test Alert", plain)
    return {
        "telegram": {"ok": tg_ok, "detail": tg_detail},
        "email": {"ok": em_ok, "detail": em_detail},
    }
