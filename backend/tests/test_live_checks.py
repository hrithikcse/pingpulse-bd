import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from app import engine as engine_module
from app.area_engine import AreaEngine
from app.checker import CheckResult
from app.config import settings
from app.engine import MonitorEngine, MonitorSnapshot
from app.routers.status_pages import public_reason


def snapshot(url):
    return MonitorSnapshot(
        id=1, url=url, method="GET", expected_status=200, timeout_seconds=10,
        is_active=True, needs_ssl_check=False, status="up", last_latency_ms=50.0,
    )


class LiveTimeoutTest(unittest.IsolatedAsyncioTestCase):
    async def timeout_used_for(self, url):
        engine = MonitorEngine()
        engine._live_semaphore = engine_module.asyncio.Semaphore(1)
        engine.client = object()
        engine._apply = AsyncMock()
        check = AsyncMock(return_value=CheckResult(True, 200, 50.0, None))
        with patch.object(engine_module, "perform_check", check):
            await engine._live_check(snapshot(url))
        return check.await_args.args[4]

    async def test_slow_website_gets_its_full_timeout(self):
        self.assertEqual(await self.timeout_used_for("https://example.com"), 10)

    async def test_cut_link_is_noticed_quickly(self):
        self.assertEqual(await self.timeout_used_for("ping://10.0.0.1"), 2)


class SettleTimeTest(unittest.TestCase):
    def test_waits_longer_when_a_device_is_checked_over_http(self):
        def device(url):
            return SimpleNamespace(url=url, interval_seconds=60, timeout_seconds=10)

        with (
            patch.object(settings, "live_check_seconds", 2),
            patch.object(settings, "http_live_check_seconds", 15),
            patch.object(settings, "failure_threshold", 2),
            patch.object(settings, "diagnosis_settle_seconds", 10),
        ):
            self.assertEqual(AreaEngine._settle_seconds([device("ping://10.0.0.1")]), 10)
            self.assertEqual(AreaEngine._settle_seconds([device("ping://10.0.0.1"), device("http://10.0.0.2")]), 41)


class PublicReasonTest(unittest.TestCase):
    def test_host_names_never_reach_the_public_page(self):
        for reason in (
            "SSL Certificate Error: Hostname mismatch, certificate is not valid for 'secret.example'.",
            "Connection Error: could not connect to secret.example",
        ):
            self.assertNotIn("secret.example", public_reason(reason))

    def test_harmless_reasons_stay_readable(self):
        self.assertEqual(public_reason("HTTP 502 Bad Gateway (expected 200)"), "HTTP 502 Bad Gateway (expected 200)")


if __name__ == "__main__":
    unittest.main()