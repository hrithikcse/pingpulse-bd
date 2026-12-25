import struct
import unittest

from app.diagnosis import BATTERY, CORE, FIBER, OK, POWER, UNKNOWN, UPS_DEVICE, UPSTREAM, AreaSignals, diagnose
from app.ping import build_echo_request, checksum
from app.schemas import MonitorCreate


def cause(target, *others, previous=OK):
    areas = {a.id: a for a in (target, *others)}
    return diagnose(target, areas, previous)[0]


def area(id, mains, ups, parent=None):
    return AreaSignals(id, parent, mains, ups)


HEALTHY = area(9, True, True)


class DiagnosisTest(unittest.TestCase):
    def test_single_area_rules(self):
        self.assertEqual(cause(area(1, True, True), HEALTHY), OK)
        self.assertEqual(cause(area(1, False, True), HEALTHY), POWER)
        self.assertEqual(cause(area(1, False, False), HEALTHY), FIBER)
        self.assertEqual(cause(area(1, True, False), HEALTHY), UPS_DEVICE)

    def test_ups_dying_during_a_power_cut_is_not_a_fiber_cut(self):
        self.assertEqual(cause(area(1, False, False), HEALTHY, previous=POWER), BATTERY)
        self.assertEqual(cause(area(1, False, False), HEALTHY, previous=BATTERY), BATTERY)

    def test_power_cut_with_an_already_dead_ups_is_not_called_a_fiber_cut(self):
        self.assertEqual(cause(area(1, False, False), HEALTHY, previous=UPS_DEVICE), UNKNOWN)

    def test_load_shedding_everywhere_is_not_an_uplink_fault(self):
        for before in (POWER, BATTERY):
            self.assertEqual(cause(area(1, False, False), area(2, False, False), previous=before), BATTERY)

    def test_one_device_is_not_enough(self):
        self.assertEqual(cause(area(1, None, False), HEALTHY), UNKNOWN)
        self.assertEqual(cause(area(1, None, None), HEALTHY), OK)

    def test_blames_the_area_nearest_the_office(self):
        near, middle, far = area(1, False, False), area(2, False, False, 1), area(3, False, False, 2)
        self.assertEqual(cause(near, middle, far, HEALTHY), FIBER)
        self.assertEqual(cause(middle, near, far, HEALTHY), UPSTREAM)
        self.assertEqual(cause(far, near, middle, HEALTHY), UPSTREAM)

    def test_power_cut_upstream_does_not_explain_a_dead_child(self):
        self.assertEqual(cause(area(2, False, False, 1), area(1, False, True), HEALTHY), FIBER)

    def test_everything_down_is_our_own_uplink(self):
        self.assertEqual(cause(area(1, False, False), area(2, False, False)), CORE)

    def test_parent_loop_does_not_hang(self):
        self.assertEqual(cause(area(1, False, True, 2), area(2, True, True, 1)), POWER)


class PingTest(unittest.TestCase):
    def test_checksum_of_a_valid_packet_is_zero(self):
        packet = build_echo_request(0x1234, 7, b"odd")
        self.assertEqual(checksum(packet), 0)
        self.assertEqual(struct.unpack("!BBHHH", packet[:8])[3:], (0x1234, 7))

    def test_targets(self):
        for good in ("ping://10.0.0.1", "ping://router.local", "tcp://10.0.0.1:22", "https://a.com"):
            MonitorCreate(name="x", url=good)
        for bad in ("ping://", "ping://-f", "tcp://10.0.0.1", "tcp://h:99999", "ftp://a.com"):
            with self.assertRaises(ValueError, msg=bad):
                MonitorCreate(name="x", url=bad)


if __name__ == "__main__":
    unittest.main()