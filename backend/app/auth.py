import secrets
from typing import Optional

from fastapi import Header, HTTPException, status

from .config import settings


def require_admin(x_admin_token: Optional[str] = Header(default=None)) -> None:
    """Protects dashboard endpoints when ADMIN_TOKEN is set. Public status pages stay open."""
    if not settings.admin_token:
        return
    if not x_admin_token or not secrets.compare_digest(x_admin_token, settings.admin_token):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Admin token missing or invalid. Set it on the Settings page.",
        )
