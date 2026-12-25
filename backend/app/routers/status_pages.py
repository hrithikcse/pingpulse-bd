from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import desc, select
from sqlalchemy.orm import Session, selectinload

from ..auth import require_admin
from ..database import get_db
from ..models import Incident, Monitor, StatusPage, utcnow
from ..schemas import (
    PublicCheck,
    PublicIncident,
    PublicMonitor,
    PublicStatusOut,
    StatusPageCreate,
    StatusPageOut,
    StatusPageUpdate,
)
from ..stats import pct, recent_checks, uptime_map

router = APIRouter(prefix="/api/status-pages", tags=["status pages"], dependencies=[Depends(require_admin)])
public_router = APIRouter(prefix="/api/public", tags=["public"])


def _out(page: StatusPage) -> StatusPageOut:
    return StatusPageOut(
        id=page.id,
        slug=page.slug,
        title=page.title,
        description=page.description or "",
        monitor_ids=[m.id for m in page.monitors],
        created_at=page.created_at,
    )


_SAFE_REASONS = (
    "HTTP ",
    "Connection Timeout",
    "Read Timeout",
    "Write Timeout",
    "Timeout",
    "Too Many Redirects",
    "DNS Resolution Failed",
    "Connection Refused",
    "Connection Reset by Peer",
    "Server closed the connection",
    "No ping reply",
    "Host unreachable",
)


def public_reason(reason: str) -> str:
    """The incident reason without details (e.g. a certificate's host name) that reveal the target."""
    if reason.startswith("SSL"):
        return "SSL error"
    return reason if reason.startswith(_SAFE_REASONS) else "Service unavailable"


def _load_monitors(db: Session, ids: list[int]) -> list[Monitor]:
    unique = list(dict.fromkeys(ids))
    if not unique:
        return []
    monitors = db.scalars(select(Monitor).where(Monitor.id.in_(unique))).all()
    missing = set(unique) - {m.id for m in monitors}
    if missing:
        raise HTTPException(status_code=400, detail=f"Unknown monitor id(s): {sorted(missing)}")
    return list(monitors)


def _slug_taken(db: Session, slug: str, exclude_id: int | None = None) -> bool:
    query = select(StatusPage.id).where(StatusPage.slug == slug)
    if exclude_id is not None:
        query = query.where(StatusPage.id != exclude_id)
    return db.scalar(query) is not None


@router.get("", response_model=list[StatusPageOut])
def list_pages(db: Session = Depends(get_db)):
    pages = db.scalars(
        select(StatusPage).options(selectinload(StatusPage.monitors)).order_by(StatusPage.created_at)
    ).all()
    return [_out(p) for p in pages]


@router.post("", response_model=StatusPageOut, status_code=status.HTTP_201_CREATED)
def create_page(payload: StatusPageCreate, db: Session = Depends(get_db)):
    if _slug_taken(db, payload.slug):
        raise HTTPException(status_code=409, detail="That slug is already in use")
    page = StatusPage(slug=payload.slug, title=payload.title.strip(), description=payload.description.strip())
    page.monitors = _load_monitors(db, payload.monitor_ids)
    db.add(page)
    db.commit()
    db.refresh(page)
    return _out(page)


@router.patch("/{page_id}", response_model=StatusPageOut)
def update_page(page_id: int, payload: StatusPageUpdate, db: Session = Depends(get_db)):
    page = db.get(StatusPage, page_id)
    if page is None:
        raise HTTPException(status_code=404, detail="Status page not found")
    data = payload.model_dump(exclude_unset=True)
    if "slug" in data and data["slug"] is not None:
        if _slug_taken(db, data["slug"], exclude_id=page.id):
            raise HTTPException(status_code=409, detail="That slug is already in use")
        page.slug = data["slug"]
    if data.get("title") is not None:
        page.title = data["title"].strip()
    if data.get("description") is not None:
        page.description = data["description"].strip()
    if data.get("monitor_ids") is not None:
        page.monitors = _load_monitors(db, data["monitor_ids"])
    db.commit()
    db.refresh(page)
    return _out(page)


@router.delete("/{page_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_page(page_id: int, db: Session = Depends(get_db)):
    page = db.get(StatusPage, page_id)
    if page is None:
        raise HTTPException(status_code=404, detail="Status page not found")
    db.delete(page)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@public_router.get("/status/{slug}", response_model=PublicStatusOut)
def public_status(slug: str, db: Session = Depends(get_db)):
    page = db.scalar(
        select(StatusPage).options(selectinload(StatusPage.monitors)).where(StatusPage.slug == slug.lower())
    )
    if page is None:
        raise HTTPException(status_code=404, detail="Status page not found")

    monitors = list(page.monitors)
    ids = [m.id for m in monitors]
    day = uptime_map(db, ids, 24)
    week = uptime_map(db, ids, 24 * 7)

    # URLs are intentionally NOT exposed on the public page
    public_monitors = [
        PublicMonitor(
            id=m.id,
            name=m.name,
            status=m.status,
            uptime_24h=pct(day.get(m.id)),
            uptime_7d=pct(week.get(m.id)),
            avg_latency_24h=(day.get(m.id) or {}).get("avg_latency"),
            recent_checks=[
                PublicCheck(checked_at=c.checked_at, is_up=c.is_up, latency_ms=c.latency_ms)
                for c in recent_checks(db, m.id, 30)
            ],
        )
        for m in monitors
    ]

    active = [m for m in monitors if m.is_active and m.status in ("up", "down")]
    down = [m for m in active if m.status == "down"]
    if not active:
        overall = "no_data"
    elif not down:
        overall = "operational"
    elif len(down) == len(active):
        overall = "major_outage"
    else:
        overall = "partial_outage"

    open_incidents = []
    if ids:
        open_incidents = db.scalars(
            select(Incident)
            .options(selectinload(Incident.monitor))
            .where(Incident.monitor_id.in_(ids), Incident.resolved_at.is_(None))
            .order_by(desc(Incident.started_at))
        ).all()

    return PublicStatusOut(
        slug=page.slug,
        title=page.title,
        description=page.description or "",
        overall=overall,
        monitors=public_monitors,
        active_incidents=[
            PublicIncident(monitor_name=i.monitor.name, started_at=i.started_at, reason=public_reason(i.reason))
            for i in open_incidents
        ],
        generated_at=utcnow(),
    )