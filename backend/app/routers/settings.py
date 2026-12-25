from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ..alerts import send_test_alert
from ..auth import require_admin
from ..config import settings
from ..database import get_db
from ..schemas import SettingsOut, SettingsUpdate, TestAlertOut
from ..settings_store import KEY_EMAIL_TO, KEY_TG_CHAT, KEY_TG_TOKEN, load_alert_config, set_setting

router = APIRouter(prefix="/api/settings", tags=["settings"], dependencies=[Depends(require_admin)])


def _mask(token: str) -> str:
    if not token:
        return ""
    bot_id = token.split(":", 1)[0]
    return f"{bot_id}:••••••{token[-4:]}"


def _settings_out(db: Session) -> SettingsOut:
    cfg = load_alert_config(db)
    return SettingsOut(
        telegram_chat_id=cfg.telegram_chat_id,
        telegram_bot_token_set=bool(cfg.telegram_bot_token),
        telegram_bot_token_source=cfg.telegram_bot_token_source,
        telegram_bot_token_hint=_mask(cfg.telegram_bot_token),
        alert_email=cfg.email_to,
        smtp_configured=bool(cfg.smtp_host),
        failure_threshold=settings.failure_threshold,
        admin_token_required=bool(settings.admin_token),
    )


@router.get("", response_model=SettingsOut)
def get_settings(db: Session = Depends(get_db)):
    return _settings_out(db)


@router.put("", response_model=SettingsOut)
def update_settings(payload: SettingsUpdate, db: Session = Depends(get_db)):
    data = payload.model_dump(exclude_unset=True)
    if "telegram_chat_id" in data and data["telegram_chat_id"] is not None:
        set_setting(db, KEY_TG_CHAT, data["telegram_chat_id"])
    if "telegram_bot_token" in data and data["telegram_bot_token"] is not None:
        set_setting(db, KEY_TG_TOKEN, data["telegram_bot_token"])
    if "alert_email" in data and data["alert_email"] is not None:
        set_setting(db, KEY_EMAIL_TO, data["alert_email"])
    db.commit()
    return _settings_out(db)


@router.post("/test-alert", response_model=TestAlertOut)
async def test_alert():
    return await send_test_alert()
