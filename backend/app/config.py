import os

from dotenv import load_dotenv

load_dotenv()


def _env(name: str, default: str = "") -> str:
    return os.getenv(name, default).strip()


def _env_int(name: str, default: int) -> int:
    raw = _env(name)
    try:
        return int(raw) if raw else default
    except ValueError:
        return default


def _env_bool(name: str, default: bool) -> bool:
    raw = _env(name).lower()
    if not raw:
        return default
    return raw in {"1", "true", "yes", "on"}


def _database_url() -> str:
    url = _env("DATABASE_URL", "sqlite:///./pingpulse.db")
    # Render / Heroku / Neon style URLs -> SQLAlchemy + psycopg3 driver
    if url.startswith("postgres://"):
        url = "postgresql+psycopg://" + url[len("postgres://"):]
    elif url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://"):]
    return url


class Settings:
    database_url: str = _database_url()

    telegram_bot_token: str = _env("TELEGRAM_BOT_TOKEN")
    telegram_chat_id: str = _env("TELEGRAM_CHAT_ID")

    admin_token: str = _env("ADMIN_TOKEN")
    cors_origins: list[str] = [
        o.strip().rstrip("/")
        for o in _env("CORS_ORIGINS", "http://localhost:3000").split(",")
        if o.strip()
    ]
    public_app_url: str = _env("PUBLIC_APP_URL", "http://localhost:3000").rstrip("/")

    failure_threshold: int = max(1, _env_int("FAILURE_THRESHOLD", 2))
    # seconds between live up/down probes of ping:// and tcp:// monitors; 0 turns all live probes off
    live_check_seconds: int = max(0, _env_int("LIVE_CHECK_SECONDS", 2))
    http_live_check_seconds: int = max(0, _env_int("HTTP_LIVE_CHECK_SECONDS", 15))
    # how long an area's devices must agree before a cause is announced
    diagnosis_settle_seconds: int = max(0, _env_int("DIAGNOSIS_SETTLE_SECONDS", 10))
    max_concurrent_checks: int = max(1, _env_int("MAX_CONCURRENT_CHECKS", 50))
    check_retention_days: int = max(7, _env_int("CHECK_RETENTION_DAYS", 14))
    alert_timezone: str = _env("ALERT_TIMEZONE", "Asia/Dhaka")

    smtp_host: str = _env("SMTP_HOST")
    smtp_port: int = _env_int("SMTP_PORT", 587)
    smtp_user: str = _env("SMTP_USER")
    smtp_password: str = _env("SMTP_PASSWORD")
    smtp_from: str = _env("SMTP_FROM")
    smtp_use_tls: bool = _env_bool("SMTP_USE_TLS", True)
    alert_email_to: str = _env("ALERT_EMAIL_TO")


settings = Settings()