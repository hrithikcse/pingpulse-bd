"""Concurrent monitoring engine: APScheduler (asyncio) + httpx + a 2-strike alert state machine."""

import asyncio
import logging
import random
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Optional

import httpx
from apscheduler.jobstores.base import JobLookupError
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from sqlalchemy import delete, desc, or_, select

from .alerts import AlertEvent, dispatch_alert
from .checker import CheckResult, fetch_ssl_expiry, perform_check
from .config import settings
from .database import SessionLocal
from .models import Area, Check, Incident, Monitor, utcnow

logger = logging.getLogger("pingpulse.engine")

SSL_RECHECK_EVERY = timedelta(hours=6)

# Live ping/tcp checks: a link that is cut usually hangs instead of refusing, so waiting for the
# monitor's full timeout would delay the alert. Allow 3x the last known latency, at least this.
LIVE_MIN_TIMEOUT = 2.0
LIVE_RETRY_SECONDS = 0.5
HTTP_RETRY_SECONDS = 3.0
LIVE_MAX_CONCURRENT = 100
# A site answering "429 Too Many Requests" gets no live checks for this long.
LIVE_BACKOFF_SECONDS = 300


@dataclass
class MonitorSnapshot:
    id: int
    url: str
    method: str
    expected_status: int
    timeout_seconds: int
    is_active: bool
    needs_ssl_check: bool
    status: str
    last_latency_ms: Optional[float]

    @property
    def is_http(self) -> bool:
        return self.url.lower().startswith(("http://", "https://"))


class MonitorEngine:
    def __init__(self) -> None:
        self.scheduler: Optional[AsyncIOScheduler] = None
        self.client: Optional[httpx.AsyncClient] = None
        self.semaphore: Optional[asyncio.Semaphore] = None
        self._background: set[asyncio.Task] = set()
        self._live_loop: Optional[asyncio.Task] = None
        self._live_semaphore: Optional[asyncio.Semaphore] = None
        self._live_running: set[int] = set()
        self._live_backoff: dict[int, float] = {}
        self._http_live_started: dict[int, float] = {}
        # per monitor: one writer at a time, and when the newest applied check began
        self._locks: dict[int, asyncio.Lock] = {}
        self._applied_start: dict[int, float] = {}

    @property
    def running(self) -> bool:
        return self.scheduler is not None and self.scheduler.running

    # ---------- lifecycle ----------

    async def start(self) -> None:
        self.client = httpx.AsyncClient(
            limits=httpx.Limits(max_connections=200, max_keepalive_connections=20),
            verify=True,
        )
        self.semaphore = asyncio.Semaphore(settings.max_concurrent_checks)
        self.scheduler = AsyncIOScheduler(
            timezone=timezone.utc,
            job_defaults={"coalesce": True, "max_instances": 1, "misfire_grace_time": 30},
        )
        self.scheduler.start()

        active = await asyncio.to_thread(self._active_monitors)
        for monitor_id, interval in active:
            self.schedule(monitor_id, interval)
        self.scheduler.add_job(
            self.cleanup_old_checks,
            "interval",
            hours=6,
            id="cleanup",
            replace_existing=True,
            next_run_time=datetime.now(timezone.utc) + timedelta(minutes=1),
        )
        if settings.live_check_seconds > 0:
            self._live_semaphore = asyncio.Semaphore(LIVE_MAX_CONCURRENT)
            self._live_loop = asyncio.create_task(self._run_live_loop())
        logger.info("Monitoring engine started with %d active monitor(s)", len(active))

    async def shutdown(self) -> None:
        if self.scheduler and self.scheduler.running:
            self.scheduler.shutdown(wait=False)
        if self._live_loop:
            self._live_loop.cancel()
        for task in list(self._background):
            task.cancel()
        if self.client:
            await self.client.aclose()
        logger.info("Monitoring engine stopped")

    # ---------- scheduling ----------

    @staticmethod
    def _job_id(monitor_id: int) -> str:
        return f"monitor-{monitor_id}"

    def schedule(self, monitor_id: int, interval_seconds: int, run_soon: bool = True) -> None:
        if not self.running:
            return
        extra = {}
        if run_soon:
            # small jitter so 50 monitors don't all fire in the same millisecond
            extra["next_run_time"] = datetime.now(timezone.utc) + timedelta(seconds=random.uniform(0.5, 4))
        self.scheduler.add_job(
            self.run_check,
            "interval",
            seconds=interval_seconds,
            args=[monitor_id],
            id=self._job_id(monitor_id),
            replace_existing=True,
            **extra,
        )

    def unschedule(self, monitor_id: int) -> None:
        if not self.running:
            return
        try:
            self.scheduler.remove_job(self._job_id(monitor_id))
        except JobLookupError:
            pass

    def scheduled_count(self) -> int:
        if not self.running:
            return 0
        return sum(1 for job in self.scheduler.get_jobs() if job.id.startswith("monitor-"))

    # ---------- the check itself ----------

    async def run_check(self, monitor_id: int) -> bool:
        """Runs one check. Returns True if a check was performed. Never raises."""
        try:
            snap = await asyncio.to_thread(self._snapshot, monitor_id)
            if snap is None or not snap.is_active:
                self.unschedule(monitor_id)
                return False

            assert self.semaphore is not None and self.client is not None
            async with self.semaphore:
                started = time.monotonic()
                result = await perform_check(
                    self.client, snap.url, snap.method, snap.expected_status, snap.timeout_seconds
                )
                ssl_expiry = None
                if snap.needs_ssl_check:
                    ssl_expiry = await fetch_ssl_expiry(snap.url, snap.timeout_seconds)

            await self._apply(snap, result, started, snap.needs_ssl_check, ssl_expiry)
            return True
        except Exception:  # noqa: BLE001 - one broken monitor must not kill the worker
            logger.exception("Unexpected error while checking monitor %s", monitor_id)
            return False

    async def _apply(
        self,
        snap: MonitorSnapshot,
        result: CheckResult,
        started: float,
        ssl_checked: bool = False,
        ssl_expiry: Optional[datetime] = None,
        only_if_changed: bool = False,
    ) -> None:
        """Saves a result, unless a check that began later has already been applied."""
        async with self._locks.setdefault(snap.id, asyncio.Lock()):
            if started < self._applied_start.get(snap.id, 0.0):
                return
            self._applied_start[snap.id] = started
            event = await asyncio.to_thread(
                self._persist, snap.id, result, ssl_checked, ssl_expiry, snap.url, only_if_changed
            )
        if event is not None:
            self._spawn(self._safe_dispatch(event))

    def _spawn(self, coro) -> None:
        task = asyncio.create_task(coro)
        self._background.add(task)
        task.add_done_callback(self._background.discard)

    # ---------- live checks (instant up/down detection) ----------

    async def _run_live_loop(self) -> None:
        """Probes active monitors on top of the scheduled checks: ping/tcp targets every
        LIVE_CHECK_SECONDS, http(s) targets only every HTTP_LIVE_CHECK_SECONDS.

        Only results that move the up/down state are saved, so check history and
        uptime figures keep following each monitor's own interval.
        """
        while True:
            try:
                for snap in await asyncio.to_thread(self._active_snapshots):
                    if snap.id in self._live_running:
                        continue
                    now = time.monotonic()
                    if now < self._live_backoff.get(snap.id, 0.0):
                        continue
                    if snap.is_http:
                        every = settings.http_live_check_seconds
                        if every <= 0 or now - self._http_live_started.get(snap.id, -every) < every:
                            continue
                        self._http_live_started[snap.id] = now
                    self._live_running.add(snap.id)
                    self._spawn(self._live_check(snap))
            except Exception:  # noqa: BLE001 - keep the loop alive through DB hiccups
                logger.exception("Live check loop error")
            await asyncio.sleep(settings.live_check_seconds)

    async def _live_check(self, snap: MonitorSnapshot) -> None:
        try:
            timeout = float(snap.timeout_seconds)
            if not snap.is_http and snap.status != "pending":
                timeout = min(timeout, max(LIVE_MIN_TIMEOUT, 3 * (snap.last_latency_ms or 0) / 1000))
            # A failure on an "up" link is re-tested right away until the threshold is
            # reached, instead of waiting for the next round.
            attempts = 1 if snap.status == "down" else settings.failure_threshold
            for attempt in range(attempts):
                if attempt:
                    await asyncio.sleep(HTTP_RETRY_SECONDS if snap.is_http else LIVE_RETRY_SECONDS)
                assert self._live_semaphore is not None and self.client is not None
                async with self._live_semaphore:
                    started = time.monotonic()
                    result = await perform_check(
                        self.client, snap.url, snap.method, snap.expected_status, timeout
                    )
                if result.status_code == 429 and not result.is_up:
                    self._live_backoff[snap.id] = time.monotonic() + LIVE_BACKOFF_SECONDS
                    logger.warning("Monitor %s is rate-limiting us; live checks paused for it", snap.id)
                    return
                await self._apply(snap, result, started, only_if_changed=True)
                if result.is_up:
                    return
        except Exception:  # noqa: BLE001
            logger.exception("Live check failed for monitor %s", snap.id)
        finally:
            self._live_running.discard(snap.id)

    async def _safe_dispatch(self, event: AlertEvent) -> None:
        try:
            await dispatch_alert(event)
        except Exception:  # noqa: BLE001
            logger.exception("Alert dispatch failed for monitor %s", event.monitor_id)

    # ---------- DB helpers (run in a worker thread) ----------

    @staticmethod
    def _active_monitors() -> list[tuple[int, int]]:
        with SessionLocal() as db:
            rows = db.execute(
                select(Monitor.id, Monitor.interval_seconds).where(Monitor.is_active.is_(True))
            ).all()
            return [(r[0], r[1]) for r in rows]

    @staticmethod
    def _to_snapshot(m: Monitor) -> MonitorSnapshot:
        needs_ssl = m.url.lower().startswith("https://") and (
            m.ssl_checked_at is None or utcnow() - m.ssl_checked_at > SSL_RECHECK_EVERY
        )
        return MonitorSnapshot(
            id=m.id,
            url=m.url,
            method=m.method,
            expected_status=m.expected_status,
            timeout_seconds=m.timeout_seconds,
            is_active=m.is_active,
            needs_ssl_check=needs_ssl,
            status=m.status,
            last_latency_ms=m.last_latency_ms,
        )

    @classmethod
    def _snapshot(cls, monitor_id: int) -> Optional[MonitorSnapshot]:
        with SessionLocal() as db:
            m = db.get(Monitor, monitor_id)
            return None if m is None else cls._to_snapshot(m)

    @classmethod
    def _active_snapshots(cls) -> list[MonitorSnapshot]:
        with SessionLocal() as db:
            rows = db.scalars(select(Monitor).where(Monitor.is_active.is_(True))).all()
            return [cls._to_snapshot(m) for m in rows]

    @staticmethod
    def _persist(
        monitor_id: int,
        result: CheckResult,
        ssl_checked: bool,
        ssl_expiry: Optional[datetime],
        checked_url: str,
        only_if_changed: bool = False,
    ) -> Optional[AlertEvent]:
        """Saves the check and runs the state machine. Returns an AlertEvent on a state change."""
        with SessionLocal() as db:
            m = db.get(Monitor, monitor_id)
            if m is None or not m.is_active or m.url != checked_url:
                return None  # deleted, paused or re-pointed while the check was running
            if only_if_changed:
                settled = (
                    m.status == "up" and m.consecutive_failures == 0
                    if result.is_up
                    else m.status == "down"
                )
                if settled:
                    return None

            now = utcnow()
            db.add(
                Check(
                    monitor_id=m.id,
                    checked_at=now,
                    is_up=result.is_up,
                    status_code=result.status_code,
                    latency_ms=result.latency_ms,
                    error=result.error,
                )
            )
            m.last_checked_at = now
            m.last_latency_ms = result.latency_ms
            m.last_status_code = result.status_code
            m.last_error = result.error
            if ssl_checked:
                m.ssl_checked_at = now
                if ssl_expiry is not None:
                    m.ssl_expires_at = ssl_expiry

            event: Optional[AlertEvent] = None
            open_incident = db.scalar(
                select(Incident)
                .where(Incident.monitor_id == m.id, Incident.resolved_at.is_(None))
                .order_by(desc(Incident.started_at))
                .limit(1)
            )

            if result.is_up:
                # ---- success path ----
                if m.status == "down":
                    if open_incident is not None:
                        open_incident.resolved_at = now
                    event = AlertEvent(
                        kind="recovered",
                        monitor_id=m.id,
                        monitor_name=m.name,
                        url=m.url,
                        reason=open_incident.reason if open_incident else None,
                        started_at=open_incident.started_at if open_incident else None,
                        resolved_at=now,
                        status_code=result.status_code,
                        latency_ms=result.latency_ms,
                    )
                elif open_incident is not None:
                    open_incident.resolved_at = now  # stale incident safety net, no alert
                m.status = "up"
                m.consecutive_failures = 0
            else:
                # ---- failure path ----
                m.consecutive_failures += 1
                if m.consecutive_failures >= settings.failure_threshold and m.status != "down":
                    db.flush()
                    # downtime started at the FIRST of the consecutive failed checks
                    recent_times = db.scalars(
                        select(Check.checked_at)
                        .where(Check.monitor_id == m.id)
                        .order_by(desc(Check.checked_at))
                        .limit(m.consecutive_failures)
                    ).all()
                    started_at = min(recent_times) if recent_times else now
                    m.status = "down"
                    if open_incident is None:
                        db.add(
                            Incident(
                                monitor_id=m.id,
                                started_at=started_at,
                                reason=result.error or "Unknown error",
                            )
                        )
                    event = AlertEvent(
                        kind="down",
                        monitor_id=m.id,
                        monitor_name=m.name,
                        url=m.url,
                        reason=result.error,
                        started_at=started_at,
                        consecutive_failures=m.consecutive_failures,
                        status_code=result.status_code,
                    )
                # 1 failure while "up" stays "up": that's the anti-false-positive buffer

            if event is not None:
                # area devices are reported once, with the cause, by the area engine
                in_area = db.scalar(
                    select(Area.id)
                    .where(or_(Area.mains_monitor_id == m.id, Area.ups_monitor_id == m.id))
                    .limit(1)
                )
                if in_area is not None:
                    event = None

            db.commit()
            return event

    async def cleanup_old_checks(self) -> None:
        def _cleanup() -> int:
            cutoff = utcnow() - timedelta(days=settings.check_retention_days)
            with SessionLocal() as db:
                res = db.execute(delete(Check).where(Check.checked_at < cutoff))
                db.commit()
                return res.rowcount or 0

        try:
            removed = await asyncio.to_thread(_cleanup)
            if removed:
                logger.info("Cleanup removed %d old check rows", removed)
        except Exception:  # noqa: BLE001
            logger.exception("Cleanup job failed")


monitor_engine = MonitorEngine()