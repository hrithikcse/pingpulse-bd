import asyncio
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import desc, select
from sqlalchemy.orm import Session, selectinload

from ..auth import require_admin
from ..database import SessionLocal, get_db
from ..engine import monitor_engine
from ..models import Check, Incident, Monitor, utcnow
from ..schemas import CheckOut, IncidentOut, MonitorCreate, MonitorLiveOut, MonitorOut, MonitorUpdate
from ..stats import downsample, incident_out, monitor_outs

router = APIRouter(prefix="/api/monitors", tags=["monitors"], dependencies=[Depends(require_admin)])


def _get_or_404(db: Session, monitor_id: int) -> Monitor:
    monitor = db.get(Monitor, monitor_id)
    if monitor is None:
        raise HTTPException(status_code=404, detail="Monitor not found")
    return monitor


@router.get("", response_model=list[MonitorOut])
def list_monitors(db: Session = Depends(get_db)):
    monitors = db.scalars(select(Monitor).order_by(Monitor.created_at)).all()
    return monitor_outs(db, list(monitors))


@router.get("/live", response_model=list[MonitorLiveOut])
def live_status(db: Session = Depends(get_db)):
    """Just the current state, cheap enough for the dashboard to ask every second."""
    rows = db.execute(select(Monitor.id, Monitor.name, Monitor.status).order_by(Monitor.id)).all()
    return [MonitorLiveOut(id=r.id, name=r.name, status=r.status) for r in rows]


@router.post("", response_model=MonitorOut, status_code=status.HTTP_201_CREATED)
def create_monitor(payload: MonitorCreate, db: Session = Depends(get_db)):
    monitor = Monitor(**payload.model_dump(), status="pending", is_active=True)
    db.add(monitor)
    db.commit()
    db.refresh(monitor)
    monitor_engine.schedule(monitor.id, monitor.interval_seconds)
    return monitor_outs(db, [monitor])[0]


@router.get("/{monitor_id}", response_model=MonitorOut)
def get_monitor(monitor_id: int, db: Session = Depends(get_db)):
    return monitor_outs(db, [_get_or_404(db, monitor_id)])[0]


@router.patch("/{monitor_id}", response_model=MonitorOut)
def update_monitor(monitor_id: int, payload: MonitorUpdate, db: Session = Depends(get_db)):
    monitor = _get_or_404(db, monitor_id)
    data = payload.model_dump(exclude_unset=True)

    new_interval = data.get("interval_seconds", monitor.interval_seconds)
    new_timeout = data.get("timeout_seconds", monitor.timeout_seconds)
    if new_timeout >= new_interval:
        raise HTTPException(status_code=422, detail="Timeout must be shorter than the check interval")

    url_changed = "url" in data and data["url"] != monitor.url
    was_active = monitor.is_active
    for key, value in data.items():
        setattr(monitor, key, value)

    if url_changed:
        monitor.ssl_expires_at = None
        monitor.ssl_checked_at = None

    now = utcnow()
    if was_active and not monitor.is_active:
        # Pausing: close any open incident so downtime stats stay honest
        monitor.status = "paused"
        monitor.consecutive_failures = 0
        for inc in db.scalars(
            select(Incident).where(Incident.monitor_id == monitor.id, Incident.resolved_at.is_(None))
        ):
            inc.resolved_at = now
    elif (not was_active and monitor.is_active) or url_changed:
        monitor.status = "pending"
        monitor.consecutive_failures = 0
        if url_changed:
            for inc in db.scalars(
                select(Incident).where(Incident.monitor_id == monitor.id, Incident.resolved_at.is_(None))
            ):
                inc.resolved_at = now

    db.commit()
    db.refresh(monitor)

    if monitor.is_active:
        monitor_engine.schedule(monitor.id, monitor.interval_seconds)
    else:
        monitor_engine.unschedule(monitor.id)
    return monitor_outs(db, [monitor])[0]


@router.delete("/{monitor_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_monitor(monitor_id: int, db: Session = Depends(get_db)):
    monitor = _get_or_404(db, monitor_id)
    monitor_engine.unschedule(monitor.id)
    db.delete(monitor)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{monitor_id}/check", response_model=MonitorOut)
async def check_now(monitor_id: int):
    def _load():
        with SessionLocal() as db:
            m = db.get(Monitor, monitor_id)
            return None if m is None else m.is_active

    active = await asyncio.to_thread(_load)
    if active is None:
        raise HTTPException(status_code=404, detail="Monitor not found")
    if not active:
        raise HTTPException(status_code=400, detail="Monitor is paused — resume it first")
    await monitor_engine.run_check(monitor_id)

    def _result():
        with SessionLocal() as db:
            return monitor_outs(db, [db.get(Monitor, monitor_id)])[0]

    return await asyncio.to_thread(_result)


@router.get("/{monitor_id}/checks", response_model=list[CheckOut])
def get_checks(
    monitor_id: int,
    hours: int = Query(24, ge=1, le=168),
    db: Session = Depends(get_db),
):
    _get_or_404(db, monitor_id)
    since = utcnow() - timedelta(hours=hours)
    rows = db.execute(
        select(Check.checked_at, Check.is_up, Check.status_code, Check.latency_ms, Check.error)
        .where(Check.monitor_id == monitor_id, Check.checked_at >= since)
        .order_by(Check.checked_at)
    ).all()
    return downsample(rows)


@router.get("/{monitor_id}/incidents", response_model=list[IncidentOut])
def get_monitor_incidents(
    monitor_id: int,
    limit: int = Query(50, ge=1, le=500),
    db: Session = Depends(get_db),
):
    _get_or_404(db, monitor_id)
    incidents = db.scalars(
        select(Incident)
        .options(selectinload(Incident.monitor))
        .where(Incident.monitor_id == monitor_id)
        .order_by(desc(Incident.started_at))
        .limit(limit)
    ).all()
    return [incident_out(i) for i in incidents]
