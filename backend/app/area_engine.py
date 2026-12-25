"""Turns raw device states into area outages: waits until the picture is stable, saves it, sends one alert."""

import asyncio
import logging
import time
from dataclasses import dataclass
from typing import Optional

from sqlalchemy import select

from .alerts import AreaAlert, dispatch_area_alert
from .config import settings
from .database import SessionLocal
from .diagnosis import OK, UPSTREAM, AreaSignals, diagnose
from .engine import HTTP_RETRY_SECONDS
from .models import Area, Monitor, Outage, utcnow

logger = logging.getLogger("pingpulse.areas")

TICK_SECONDS = 1


@dataclass
class _Pending:
    cause: str
    since: float  # monotonic, for the settle time
    started_at: object  # wall clock, stored as the start of the outage


class AreaEngine:
    def __init__(self) -> None:
        self._task: Optional[asyncio.Task] = None
        self._alerts: set[asyncio.Task] = set()
        self._pending: dict[int, _Pending] = {}

    def start(self) -> None:
        self._task = asyncio.create_task(self._loop())

    async def shutdown(self) -> None:
        for task in [self._task, *self._alerts]:
            if task:
                task.cancel()

    async def _loop(self) -> None:
        while True:
            try:
                for alert in await asyncio.to_thread(self.tick):
                    task = asyncio.create_task(self._send(alert))
                    self._alerts.add(task)
                    task.add_done_callback(self._alerts.discard)
            except Exception:  # noqa: BLE001 - keep diagnosing after a DB hiccup
                logger.exception("Area diagnosis failed")
            await asyncio.sleep(TICK_SECONDS)

    @staticmethod
    async def _send(alert: AreaAlert) -> None:
        try:
            await dispatch_area_alert(alert)
        except Exception:  # noqa: BLE001
            logger.exception("Area alert failed for %s", alert.area_name)

    @staticmethod
    def _settle_seconds(devices: list[Monitor]) -> float:
        """The two devices are never noticed down in the same instant; deciding too early
        would call every fiber cut a power cut for a moment."""

        def slowest_notice(m: Monitor) -> float:
            """Longest time until this device's failure is noticed."""
            is_http = m.url.lower().startswith(("http://", "https://"))
            if settings.live_check_seconds > 0 and not is_http:
                return settings.live_check_seconds * 3
            if settings.live_check_seconds > 0 and settings.http_live_check_seconds > 0:
                tries = settings.failure_threshold
                return settings.http_live_check_seconds + tries * (m.timeout_seconds + HTTP_RETRY_SECONDS)
            return (m.interval_seconds + m.timeout_seconds) * settings.failure_threshold

        return max([settings.diagnosis_settle_seconds, *(slowest_notice(m) for m in devices)])

    def tick(self) -> list[AreaAlert]:
        alerts: list[AreaAlert] = []
        with SessionLocal() as db:
            areas = db.scalars(select(Area)).all()
            if not areas:
                return alerts
            ids = {i for a in areas for i in (a.mains_monitor_id, a.ups_monitor_id) if i is not None}
            monitors = {m.id: m for m in db.scalars(select(Monitor).where(Monitor.id.in_(ids)))}
            open_outages = {o.area_id: o for o in db.scalars(select(Outage).where(Outage.resolved_at.is_(None)))}

            def signal(monitor_id: Optional[int]) -> Optional[bool]:
                status = monitors[monitor_id].status if monitor_id in monitors else None
                return {"up": True, "down": False}.get(status)

            signals = {a.id: AreaSignals(a.id, a.parent_id, signal(a.mains_monitor_id), signal(a.ups_monitor_id)) for a in areas}

            for area in areas:
                devices = [monitors[i] for i in (area.mains_monitor_id, area.ups_monitor_id) if i in monitors]
                if any(m.status == "pending" for m in devices):
                    continue  # first check still running
                outage = open_outages.get(area.id)
                current = outage.cause if outage else OK
                cause, evidence = diagnose(signals[area.id], signals, current)
                if cause == current:
                    self._pending.pop(area.id, None)
                    continue

                pending = self._pending.get(area.id)
                if pending is None or pending.cause != cause:
                    # the outage began when the area first looked wrong, not when we settled on a reason
                    started = pending.started_at if pending and pending.cause != OK and outage is None else utcnow()
                    pending = self._pending[area.id] = _Pending(cause, time.monotonic(), started)
                if time.monotonic() - pending.since < self._settle_seconds(devices):
                    continue

                del self._pending[area.id]
                if cause == OK:
                    outage.resolved_at = pending.started_at
                elif outage is None:
                    outage = Outage(area_id=area.id, started_at=pending.started_at, cause=cause, evidence=evidence)
                    db.add(outage)
                else:
                    outage.cause, outage.evidence = cause, evidence
                logger.info("Area %s: %s -> %s", area.name, current, cause)
                # areas behind a broken one are part of that outage, not news of their own
                if UPSTREAM not in (cause, current) or (current == UPSTREAM and cause != OK):
                    if cause != UPSTREAM:
                        alerts.append(
                            AreaAlert(
                                area_name=area.name,
                                cause=cause,
                                previous=current,
                                evidence=evidence,
                                started_at=outage.started_at,
                                resolved_at=outage.resolved_at,
                                behind=self._names_behind(area.id, areas) if cause != OK else [],
                            )
                        )
            db.commit()
        return alerts

    @staticmethod
    def _names_behind(area_id: int, areas) -> list[str]:
        names, frontier, seen = [], [area_id], {area_id}
        while frontier:
            current = frontier.pop()
            for a in areas:
                if a.parent_id == current and a.id not in seen:
                    seen.add(a.id)
                    names.append(a.name)
                    frontier.append(a.id)
        return names


area_engine = AreaEngine()