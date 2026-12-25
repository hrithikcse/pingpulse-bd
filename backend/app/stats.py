import math
from datetime import timedelta
from typing import Optional

from sqlalchemy import case, desc, func, select
from sqlalchemy.orm import Session

from .models import Check, Incident, Monitor, utcnow
from .schemas import CheckOut, IncidentOut, MonitorOut


def uptime_map(db: Session, monitor_ids: list[int], hours: int) -> dict[int, dict]:
    if not monitor_ids:
        return {}
    since = utcnow() - timedelta(hours=hours)
    rows = db.execute(
        select(
            Check.monitor_id,
            func.count(Check.id),
            func.sum(case((Check.is_up, 1), else_=0)),
            func.avg(case((Check.is_up, Check.latency_ms), else_=None)),
        )
        .where(Check.monitor_id.in_(monitor_ids), Check.checked_at >= since)
        .group_by(Check.monitor_id)
    ).all()
    return {
        r[0]: {
            "total": int(r[1] or 0),
            "up": int(r[2] or 0),
            "avg_latency": round(float(r[3]), 1) if r[3] is not None else None,
        }
        for r in rows
    }


def pct(stat: Optional[dict]) -> Optional[float]:
    if not stat or not stat["total"]:
        return None
    return round(stat["up"] / stat["total"] * 100, 2)


def recent_checks(db: Session, monitor_id: int, limit: int = 30) -> list[Check]:
    rows = db.scalars(
        select(Check).where(Check.monitor_id == monitor_id).order_by(desc(Check.checked_at)).limit(limit)
    ).all()
    return list(reversed(rows))


def monitor_outs(db: Session, monitors: list[Monitor]) -> list[MonitorOut]:
    ids = [m.id for m in monitors]
    day = uptime_map(db, ids, 24)
    week = uptime_map(db, ids, 24 * 7)
    out = []
    for m in monitors:
        item = MonitorOut.model_validate(m)
        item.uptime_24h = pct(day.get(m.id))
        item.uptime_7d = pct(week.get(m.id))
        item.avg_latency_24h = (day.get(m.id) or {}).get("avg_latency")
        item.recent_checks = [CheckOut.model_validate(c) for c in recent_checks(db, m.id)]
        out.append(item)
    return out


def incident_out(incident: Incident) -> IncidentOut:
    end = incident.resolved_at or utcnow()
    return IncidentOut(
        id=incident.id,
        monitor_id=incident.monitor_id,
        monitor_name=incident.monitor.name if incident.monitor else f"Monitor #{incident.monitor_id}",
        started_at=incident.started_at,
        resolved_at=incident.resolved_at,
        reason=incident.reason,
        duration_seconds=max(0.0, (end - incident.started_at).total_seconds()),
        ongoing=incident.resolved_at is None,
    )


def downsample(rows: list, max_points: int = 360) -> list[CheckOut]:
    """Keeps charts fast for 7-day ranges by averaging checks into buckets."""
    if len(rows) <= max_points:
        return [
            CheckOut(
                checked_at=r.checked_at,
                is_up=r.is_up,
                status_code=r.status_code,
                latency_ms=r.latency_ms,
                error=r.error,
            )
            for r in rows
        ]
    size = math.ceil(len(rows) / max_points)
    out = []
    for i in range(0, len(rows), size):
        chunk = rows[i : i + size]
        ups = [r for r in chunk if r.is_up and r.latency_ms is not None]
        all_up = all(r.is_up for r in chunk)
        error = next((r.error for r in chunk if r.error), None)
        out.append(
            CheckOut(
                checked_at=chunk[-1].checked_at,
                is_up=all_up,
                status_code=chunk[-1].status_code,
                latency_ms=round(sum(r.latency_ms for r in ups) / len(ups), 1) if ups else None,
                error=None if all_up else error,
            )
        )
    return out
