"""Adds demo monitors + a demo status page.  Run:  python -m app.seed"""

from sqlalchemy import select

from .database import Base, SessionLocal, engine
from .models import Monitor, StatusPage

DEMO_MONITORS = [
    {"name": "Google", "url": "https://www.google.com", "interval_seconds": 60},
    {"name": "GitHub API", "url": "https://api.github.com", "interval_seconds": 60},
    {"name": "Cloudflare DNS", "url": "https://1.1.1.1", "interval_seconds": 60},
    # Deliberately broken targets so you can demo incidents + alerts live:
    {"name": "Demo: Broken DNS", "url": "https://this-host-does-not-exist.pingpulse-demo.invalid", "interval_seconds": 60},
    {"name": "Demo: HTTP 502", "url": "https://httpbin.org/status/502", "interval_seconds": 60},
]


def main() -> None:
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        existing = {m.url for m in db.scalars(select(Monitor)).all()}
        created = []
        for data in DEMO_MONITORS:
            if data["url"] in existing:
                continue
            monitor = Monitor(**data, method="GET", expected_status=200, timeout_seconds=10, status="pending")
            db.add(monitor)
            created.append(monitor)
        db.flush()

        if db.scalar(select(StatusPage).where(StatusPage.slug == "demo")) is None:
            page = StatusPage(slug="demo", title="PingPulse BD Demo", description="Live status of our demo services.")
            page.monitors = list(db.scalars(select(Monitor)).all())
            db.add(page)
        db.commit()
        print(f"Seed complete: {len(created)} new monitor(s). Public page: /status/demo")


if __name__ == "__main__":
    main()
