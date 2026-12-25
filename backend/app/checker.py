"""Single HTTP check + SSL certificate inspection. Never raises: every failure becomes a CheckResult."""

import asyncio
import logging
import socket
import ssl
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Optional
from urllib.parse import urlparse

import httpx

from .ping import ProbeError, ping, tcp_connect

logger = logging.getLogger("pingpulse.checker")

USER_AGENT = "PingPulseBD/1.0 (+uptime monitor)"


@dataclass
class CheckResult:
    is_up: bool
    status_code: Optional[int]
    latency_ms: Optional[float]
    error: Optional[str]


def _exception_chain(exc: BaseException):
    seen = set()
    current: Optional[BaseException] = exc
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        yield current
        current = current.__cause__ or current.__context__


def classify_error(exc: BaseException) -> str:
    """Turn low-level exceptions into short human-readable incident reasons."""
    if isinstance(exc, ProbeError):
        return str(exc)
    if isinstance(exc, httpx.ConnectTimeout):
        return "Connection Timeout"
    if isinstance(exc, httpx.ReadTimeout):
        return "Read Timeout (server accepted the connection but did not respond)"
    if isinstance(exc, httpx.WriteTimeout):
        return "Write Timeout"
    if isinstance(exc, httpx.PoolTimeout):
        return "Connection Pool Timeout"
    if isinstance(exc, (httpx.TimeoutException, asyncio.TimeoutError)):
        return "Timeout"
    if isinstance(exc, httpx.TooManyRedirects):
        return "Too Many Redirects"

    for item in _exception_chain(exc):
        if isinstance(item, socket.gaierror):
            return "DNS Resolution Failed (host not found)"
        if isinstance(item, ssl.SSLCertVerificationError):
            detail = getattr(item, "verify_message", "") or "verification failed"
            return f"SSL Certificate Error: {detail}"
        if isinstance(item, ssl.SSLError):
            return f"SSL Error: {getattr(item, 'reason', None) or item}"
        if isinstance(item, ConnectionRefusedError):
            return "Connection Refused"
        if isinstance(item, ConnectionResetError):
            return "Connection Reset by Peer"

    message = str(exc).lower()
    dns_markers = (
        "name or service not known",
        "nodename nor servname",
        "getaddrinfo failed",
        "temporary failure in name resolution",
        "no address associated with hostname",
        "name resolution",
    )
    if any(marker in message for marker in dns_markers):
        return "DNS Resolution Failed (host not found)"
    if "certificate" in message:
        return f"SSL Certificate Error: {str(exc)[:200]}"
    if "ssl" in message or "tls" in message:
        return f"SSL Error: {str(exc)[:200]}"
    if "connection refused" in message:
        return "Connection Refused"
    if isinstance(exc, httpx.RemoteProtocolError):
        return "Server closed the connection unexpectedly"
    if isinstance(exc, httpx.ConnectError):
        return f"Connection Error: {str(exc)[:200] or 'could not connect'}"

    text = str(exc).strip()
    return f"{type(exc).__name__}: {text[:200]}" if text else type(exc).__name__


async def perform_check(
    client: httpx.AsyncClient,
    url: str,
    method: str,
    expected_status: int,
    timeout_seconds: float,
) -> CheckResult:
    start = time.perf_counter()
    try:
        target = urlparse(url)
        if target.scheme == "ping":
            return CheckResult(True, None, round(await ping(target.hostname, timeout_seconds), 1), None)
        if target.scheme == "tcp":
            rtt = await tcp_connect(target.hostname, target.port, timeout_seconds)
            return CheckResult(True, None, round(rtt, 1), None)
        # Streaming: we only wait for status + headers, so a huge body never slows the check.
        async with client.stream(
            method,
            url,
            timeout=httpx.Timeout(timeout_seconds),
            follow_redirects=True,
            headers={"User-Agent": USER_AGENT, "Accept": "*/*"},
        ) as response:
            latency_ms = round((time.perf_counter() - start) * 1000, 1)
            code = response.status_code
            if code == expected_status:
                return CheckResult(True, code, latency_ms, None)
            phrase = response.reason_phrase or ""
            return CheckResult(
                False,
                code,
                latency_ms,
                f"HTTP {code} {phrase}".strip() + f" (expected {expected_status})",
            )
    except Exception as exc:  # noqa: BLE001 - the worker must never crash
        return CheckResult(False, None, None, classify_error(exc))


async def fetch_ssl_expiry(url: str, timeout_seconds: int) -> Optional[datetime]:
    """Returns the certificate's notAfter as naive UTC, or None if not HTTPS / unreachable."""
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.hostname:
        return None
    host = parsed.hostname
    try:
        port = parsed.port or 443
    except ValueError:
        return None

    writer = None
    try:
        context = ssl.create_default_context()
        _reader, writer = await asyncio.wait_for(
            asyncio.open_connection(host, port, ssl=context, server_hostname=host),
            timeout=timeout_seconds,
        )
        cert = writer.get_extra_info("peercert") or {}
        not_after = cert.get("notAfter")
        if not not_after:
            return None
        ts = ssl.cert_time_to_seconds(not_after)
        return datetime.fromtimestamp(ts, tz=timezone.utc).replace(tzinfo=None)
    except Exception as exc:  # noqa: BLE001
        logger.debug("SSL expiry lookup failed for %s: %s", url, exc)
        return None
    finally:
        if writer is not None:
            writer.close()
            try:
                await asyncio.wait_for(writer.wait_closed(), timeout=2)
            except Exception:  # noqa: BLE001
                pass
