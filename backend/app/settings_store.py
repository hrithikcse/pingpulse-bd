from dataclasses import dataclass
from typing import Optional

from sqlalchemy.orm import Session

from .config import settings
from .database import SessionLocal
from .models import AppSetting

KEY_TG_TOKEN = "telegram_bot_token"
KEY_TG_CHAT = "telegram_chat_id"
KEY_EMAIL_TO = "alert_email"


def get_setting(db: Session, key: str) -> Optional[str]:
    row = db.get(AppSetting, key)
    return row.value if row else None


def set_setting(db: Session, key: str, value: Optional[str]) -> None:
    row = db.get(AppSetting, key)
    if not value:
        if row:
            db.delete(row)
        return
    if row:
        row.value = value
    else:
        db.add(AppSetting(key=key, value=value))


@dataclass
class AlertConfig:
    telegram_bot_token: str
    telegram_bot_token_source: Optional[str]
    telegram_chat_id: str
    email_to: str
    smtp_host: str
    smtp_port: int
    smtp_user: str
    smtp_password: str
    smtp_from: str
    smtp_use_tls: bool


def load_alert_config(db: Optional[Session] = None) -> AlertConfig:
    """Dashboard values override .env values."""
    own_session = db is None
    session = db or SessionLocal()
    try:
        db_token = get_setting(session, KEY_TG_TOKEN) or ""
        if db_token:
            token, source = db_token, "dashboard"
        elif settings.telegram_bot_token:
            token, source = settings.telegram_bot_token, "env"
        else:
            token, source = "", None
        return AlertConfig(
            telegram_bot_token=token,
            telegram_bot_token_source=source,
            telegram_chat_id=get_setting(session, KEY_TG_CHAT) or settings.telegram_chat_id,
            email_to=get_setting(session, KEY_EMAIL_TO) or settings.alert_email_to,
            smtp_host=settings.smtp_host,
            smtp_port=settings.smtp_port,
            smtp_user=settings.smtp_user,
            smtp_password=settings.smtp_password,
            smtp_from=settings.smtp_from or settings.smtp_user,
            smtp_use_tls=settings.smtp_use_tls,
        )
    finally:
        if own_session:
            session.close()
