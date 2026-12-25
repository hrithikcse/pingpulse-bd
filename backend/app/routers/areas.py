from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from ..auth import require_admin
from ..database import get_db
from ..diagnosis import CAUSES, CONFIRMABLE, OK, spoken
from ..models import Area, Monitor, Outage, utcnow
from ..schemas import AccuracyOut, AreaInput, AreaLiveOut, AreaOut, OutageConfirm, OutageOut

router = APIRouter(prefix="/api", tags=["areas"], dependencies=[Depends(require_admin)])


def _open_outages(db: Session) -> dict[int, Outage]:
    return {o.area_id: o for o in db.scalars(select(Outage).where(Outage.resolved_at.is_(None)))}


def _area_outs(db: Session, areas: list[Area]) -> list[AreaOut]:
    outages = _open_outages(db)
    statuses = dict(db.execute(select(Monitor.id, Monitor.status)).all())
    result = []
    for a in areas:
        outage = outages.get(a.id)
        info = CAUSES[outage.cause] if outage else None
        result.append(
            AreaOut(
                id=a.id,
                name=a.name,
                parent_id=a.parent_id,
                mains_monitor_id=a.mains_monitor_id,
                ups_monitor_id=a.ups_monitor_id,
                mains_status=statuses.get(a.mains_monitor_id),
                ups_status=statuses.get(a.ups_monitor_id),
                cause=outage.cause if outage else OK,
                label=info.label if info else "Normal",
                action=info.action if info else "",
                action_bn=info.action_bn if info else "",
                evidence=outage.evidence if outage else "",
                since=outage.started_at if outage else None,
            )
        )
    return result


def _validate(db: Session, data: AreaInput, area_id: Optional[int] = None) -> None:
    if data.mains_monitor_id is not None and data.mains_monitor_id == data.ups_monitor_id:
        raise HTTPException(422, "The two devices must be different monitors")
    for monitor_id in (data.mains_monitor_id, data.ups_monitor_id):
        if monitor_id is not None and db.get(Monitor, monitor_id) is None:
            raise HTTPException(422, "Monitor not found")
    parents = dict(db.execute(select(Area.id, Area.parent_id)).all())
    if data.parent_id is not None and data.parent_id not in parents:
        raise HTTPException(422, "Parent area not found")
    seen, current = set(), data.parent_id
    while current is not None and current not in seen:
        if current == area_id:
            raise HTTPException(422, "An area cannot be connected through itself")
        seen.add(current)
        current = parents.get(current)


@router.get("/areas", response_model=list[AreaOut])
def list_areas(db: Session = Depends(get_db)):
    return _area_outs(db, list(db.scalars(select(Area).order_by(Area.id))))


@router.get("/areas/live", response_model=list[AreaLiveOut])
def live_areas(db: Session = Depends(get_db)):
    outages = _open_outages(db)
    result = []
    for a in db.scalars(select(Area).order_by(Area.id)):
        cause = outages[a.id].cause if a.id in outages else OK
        result.append(AreaLiveOut(id=a.id, cause=cause, say=spoken(a.name, cause)))
    return result


@router.post("/areas", response_model=AreaOut, status_code=status.HTTP_201_CREATED)
def create_area(payload: AreaInput, db: Session = Depends(get_db)):
    _validate(db, payload)
    area = Area(**payload.model_dump())
    db.add(area)
    db.commit()
    return _area_outs(db, [area])[0]


@router.put("/areas/{area_id}", response_model=AreaOut)
def update_area(area_id: int, payload: AreaInput, db: Session = Depends(get_db)):
    area = db.get(Area, area_id)
    if area is None:
        raise HTTPException(404, "Area not found")
    _validate(db, payload, area_id)
    for key, value in payload.model_dump().items():
        setattr(area, key, value)
    db.commit()
    return _area_outs(db, [area])[0]


@router.delete("/areas/{area_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_area(area_id: int, db: Session = Depends(get_db)):
    area = db.get(Area, area_id)
    if area is None:
        raise HTTPException(404, "Area not found")
    db.delete(area)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


def _outage_out(outage: Outage, area_name: str) -> OutageOut:
    return OutageOut(
        id=outage.id,
        area_name=area_name,
        cause=outage.cause,
        label=CAUSES[outage.cause].label,
        evidence=outage.evidence,
        confirmed_cause=outage.confirmed_cause,
        started_at=outage.started_at,
        resolved_at=outage.resolved_at,
        duration_seconds=((outage.resolved_at or utcnow()) - outage.started_at).total_seconds(),
    )


@router.get("/outages", response_model=list[OutageOut])
def list_outages(limit: int = Query(100, ge=1, le=1000), db: Session = Depends(get_db)):
    rows = db.execute(
        select(Outage, Area.name).join(Area, Area.id == Outage.area_id).order_by(desc(Outage.started_at)).limit(limit)
    ).all()
    return [_outage_out(o, name) for o, name in rows]


@router.get("/outages/accuracy", response_model=AccuracyOut)
def accuracy(db: Session = Depends(get_db)):
    """How often the diagnosis matched what the technician found on site."""
    rows = db.execute(
        select(Outage.cause, Outage.confirmed_cause, func.count())
        .where(Outage.confirmed_cause.is_not(None), Outage.cause.in_(CONFIRMABLE))
        .group_by(Outage.cause, Outage.confirmed_cause)
    ).all()
    return AccuracyOut(
        confirmed=sum(n for _, _, n in rows),
        correct=sum(n for cause, real, n in rows if cause == real),
    )


@router.patch("/outages/{outage_id}", response_model=OutageOut)
def confirm_outage(outage_id: int, payload: OutageConfirm, db: Session = Depends(get_db)):
    outage = db.get(Outage, outage_id)
    if outage is None:
        raise HTTPException(404, "Outage not found")
    outage.confirmed_cause = payload.confirmed_cause
    db.commit()
    return _outage_out(outage, db.get(Area, outage.area_id).name)
