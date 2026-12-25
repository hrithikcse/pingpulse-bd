import re
from datetime import datetime, timezone
from typing import Annotated, Literal, Optional
from urllib.parse import urlparse

from pydantic import BaseModel, ConfigDict, Field, PlainSerializer, field_validator, model_validator


def _serialize_dt(value: datetime) -> str:
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


# All datetimes leave the API as ISO-8601 UTC strings ending in "Z"
UTCDatetime = Annotated[datetime, PlainSerializer(_serialize_dt, return_type=str)]

HOST_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$")
SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


def _validate_url(value: str) -> str:
    value = value.strip()
    parsed = urlparse(value)
    if parsed.scheme in ("ping", "tcp"):
        if not HOST_RE.match(parsed.hostname or ""):
            raise ValueError(f"Use {parsed.scheme}:// followed by an IP address or host name")
        try:
            port = parsed.port
        except ValueError:
            raise ValueError("Port must be a number from 1 to 65535") from None
        if parsed.scheme == "tcp" and not port:
            raise ValueError("TCP checks need a port, e.g. tcp://10.0.0.1:22")
        return value
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError("Target must start with http://, https://, ping:// or tcp:// and include a host name")
    return value


def _validate_slug(value: str) -> str:
    value = value.strip().lower()
    if not SLUG_RE.match(value):
        raise ValueError("Slug may only contain lowercase letters, numbers and single dashes")
    return value


# ---------------- Monitors ----------------


class MonitorCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    url: str = Field(max_length=2048)
    method: Literal["GET", "HEAD"] = "GET"
    interval_seconds: int = Field(60, ge=30, le=3600)
    expected_status: int = Field(200, ge=100, le=599)
    timeout_seconds: int = Field(10, ge=1, le=60)

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Name cannot be empty")
        return v

    @field_validator("url")
    @classmethod
    def _url(cls, v: str) -> str:
        return _validate_url(v)

    @model_validator(mode="after")
    def _timeout_vs_interval(self) -> "MonitorCreate":
        if self.timeout_seconds >= self.interval_seconds:
            raise ValueError("Timeout must be shorter than the check interval")
        return self


class MonitorUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=100)
    url: Optional[str] = Field(None, max_length=2048)
    method: Optional[Literal["GET", "HEAD"]] = None
    interval_seconds: Optional[int] = Field(None, ge=30, le=3600)
    expected_status: Optional[int] = Field(None, ge=100, le=599)
    timeout_seconds: Optional[int] = Field(None, ge=1, le=60)
    is_active: Optional[bool] = None

    @field_validator("name")
    @classmethod
    def _name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return v
        v = v.strip()
        if not v:
            raise ValueError("Name cannot be empty")
        return v

    @field_validator("url")
    @classmethod
    def _url(cls, v: Optional[str]) -> Optional[str]:
        return _validate_url(v) if v is not None else v


class CheckOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    checked_at: UTCDatetime
    is_up: bool
    status_code: Optional[int] = None
    latency_ms: Optional[float] = None
    error: Optional[str] = None


class MonitorLiveOut(BaseModel):
    id: int
    name: str
    status: str


class MonitorOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    url: str
    method: str
    interval_seconds: int
    expected_status: int
    timeout_seconds: int
    is_active: bool
    status: str
    consecutive_failures: int
    last_checked_at: Optional[UTCDatetime] = None
    last_latency_ms: Optional[float] = None
    last_status_code: Optional[int] = None
    last_error: Optional[str] = None
    ssl_expires_at: Optional[UTCDatetime] = None
    created_at: UTCDatetime

    uptime_24h: Optional[float] = None
    uptime_7d: Optional[float] = None
    avg_latency_24h: Optional[float] = None
    recent_checks: list[CheckOut] = []


# ---------------- Areas ----------------


class AreaInput(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    parent_id: Optional[int] = None
    mains_monitor_id: Optional[int] = None
    ups_monitor_id: Optional[int] = None


class AreaOut(AreaInput):
    id: int
    mains_status: Optional[str] = None
    ups_status: Optional[str] = None
    cause: str
    label: str
    action: str
    action_bn: str
    evidence: str
    since: Optional[UTCDatetime] = None


class AreaLiveOut(BaseModel):
    id: int
    cause: str
    say: str


class OutageOut(BaseModel):
    id: int
    area_name: str
    cause: str
    label: str
    evidence: str
    confirmed_cause: Optional[str] = None
    started_at: UTCDatetime
    resolved_at: Optional[UTCDatetime] = None
    duration_seconds: float


class OutageConfirm(BaseModel):
    confirmed_cause: Optional[Literal["power", "battery", "fiber", "ups_device", "other"]] = None


class AccuracyOut(BaseModel):
    confirmed: int
    correct: int


# ---------------- Incidents ----------------


class IncidentOut(BaseModel):
    id: int
    monitor_id: int
    monitor_name: str
    started_at: UTCDatetime
    resolved_at: Optional[UTCDatetime] = None
    reason: str
    duration_seconds: float
    ongoing: bool


# ---------------- Status pages ----------------


class StatusPageCreate(BaseModel):
    slug: str = Field(min_length=3, max_length=60)
    title: str = Field(min_length=1, max_length=100)
    description: str = Field("", max_length=1000)
    monitor_ids: list[int] = []

    @field_validator("slug")
    @classmethod
    def _slug(cls, v: str) -> str:
        return _validate_slug(v)


class StatusPageUpdate(BaseModel):
    slug: Optional[str] = Field(None, min_length=3, max_length=60)
    title: Optional[str] = Field(None, min_length=1, max_length=100)
    description: Optional[str] = Field(None, max_length=1000)
    monitor_ids: Optional[list[int]] = None

    @field_validator("slug")
    @classmethod
    def _slug(cls, v: Optional[str]) -> Optional[str]:
        return _validate_slug(v) if v is not None else v


class StatusPageOut(BaseModel):
    id: int
    slug: str
    title: str
    description: str
    monitor_ids: list[int]
    created_at: UTCDatetime


class PublicCheck(BaseModel):
    checked_at: UTCDatetime
    is_up: bool
    latency_ms: Optional[float] = None


class PublicMonitor(BaseModel):
    id: int
    name: str
    status: str
    uptime_24h: Optional[float] = None
    uptime_7d: Optional[float] = None
    avg_latency_24h: Optional[float] = None
    recent_checks: list[PublicCheck]


class PublicIncident(BaseModel):
    monitor_name: str
    started_at: UTCDatetime
    reason: str


class PublicStatusOut(BaseModel):
    slug: str
    title: str
    description: str
    overall: Literal["operational", "partial_outage", "major_outage", "no_data"]
    monitors: list[PublicMonitor]
    active_incidents: list[PublicIncident]
    generated_at: UTCDatetime


# ---------------- Settings ----------------


class SettingsOut(BaseModel):
    telegram_chat_id: str
    telegram_bot_token_set: bool
    telegram_bot_token_source: Optional[Literal["env", "dashboard"]] = None
    telegram_bot_token_hint: str
    alert_email: str
    smtp_configured: bool
    failure_threshold: int
    admin_token_required: bool


class SettingsUpdate(BaseModel):
    # None = leave unchanged, "" = clear the value
    telegram_chat_id: Optional[str] = Field(None, max_length=64)
    telegram_bot_token: Optional[str] = Field(None, max_length=200)
    alert_email: Optional[str] = Field(None, max_length=254)

    @field_validator("telegram_chat_id")
    @classmethod
    def _chat(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return v
        v = v.strip()
        if v and not re.match(r"^(-?\d+|@[A-Za-z0-9_]{5,})$", v):
            raise ValueError("Chat ID must be a number (e.g. 123456789 or -1001234567890) or @channelname")
        return v

    @field_validator("telegram_bot_token")
    @classmethod
    def _token(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return v
        v = v.strip()
        if v and not re.match(r"^\d+:[A-Za-z0-9_-]{20,}$", v):
            raise ValueError("That doesn't look like a Telegram bot token (format: 123456:ABC-DEF...)")
        return v

    @field_validator("alert_email")
    @classmethod
    def _email(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return v
        v = v.strip()
        if v and not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", v):
            raise ValueError("Invalid email address")
        return v


class ChannelResult(BaseModel):
    ok: bool
    detail: str


class TestAlertOut(BaseModel):
    telegram: ChannelResult
    email: ChannelResult
