from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy import desc, select
from sqlalchemy.orm import Session, selectinload

from ..auth import require_admin
from ..database import get_db
from ..models import Incident
from ..schemas import IncidentOut
from ..stats import incident_out

router = APIRouter(prefix="/api/incidents", tags=["incidents"], dependencies=[Depends(require_admin)])


@router.get("", response_model=list[IncidentOut])
def list_incidents(
    limit: int = Query(100, ge=1, le=1000),
    ongoing: Optional[bool] = None,
    db: Session = Depends(get_db),
):
    query = select(Incident).options(selectinload(Incident.monitor)).order_by(desc(Incident.started_at))
    if ongoing is True:
        query = query.where(Incident.resolved_at.is_(None))
    elif ongoing is False:
        query = query.where(Incident.resolved_at.is_not(None))
    incidents = db.scalars(query.limit(limit)).all()
    return [incident_out(i) for i in incidents]
