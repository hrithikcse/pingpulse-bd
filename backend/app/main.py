import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .area_engine import area_engine
from .config import settings
from .database import Base, engine
from .engine import monitor_engine
from .routers import areas, incidents, monitors, settings as settings_router, status_pages

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)-7s %(name)s: %(message)s",
)
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("apscheduler").setLevel(logging.WARNING)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    Base.metadata.create_all(bind=engine)
    await monitor_engine.start()
    area_engine.start()
    try:
        yield
    finally:
        await area_engine.shutdown()
        await monitor_engine.shutdown()


app = FastAPI(
    title="PingPulse BD API",
    description="Lightweight website, API & server uptime monitoring with Telegram alerts.",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(monitors.router)
app.include_router(incidents.router)
app.include_router(areas.router)
app.include_router(status_pages.router)
app.include_router(status_pages.public_router)
app.include_router(settings_router.router)


@app.get("/", tags=["meta"])
def root():
    return {"name": "PingPulse BD API", "docs": "/docs", "health": "/api/health"}


@app.get("/api/health", tags=["meta"])
def health():
    return {
        "status": "ok",
        "engine_running": monitor_engine.running,
        "scheduled_monitors": monitor_engine.scheduled_count(),
    }
