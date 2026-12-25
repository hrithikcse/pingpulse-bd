"""Decides WHY an area is offline: power cut, fiber fault, or something further up the network.

Every area has two small devices:
  mains  plugged straight into the wall, so it dies the moment the power goes
  ups    on battery, so it stays reachable through a power cut

This module is pure logic (no DB, no network) so every rule can be unit-tested.
"""

from dataclasses import dataclass
from typing import Optional

OK = "ok"
POWER = "power"
BATTERY = "battery"
FIBER = "fiber"
UPS_DEVICE = "ups_device"
UPSTREAM = "upstream"
CORE = "core"
UNKNOWN = "unknown"


@dataclass(frozen=True)
class CauseInfo:
    label: str
    action: str
    action_bn: str


CAUSES: dict[str, CauseInfo] = {
    POWER: CauseInfo("Power cut", "Do not send a technician", "কারেন্ট গেছে। লোক পাঠাবেন না।"),
    BATTERY: CauseInfo("Power cut, battery empty", "Do not send a technician yet", "কারেন্ট নেই, ব্যাটারিও শেষ। এখনই লোক পাঠাবেন না।"),
    FIBER: CauseInfo("Fiber fault", "Send a technician now", "ফাইবার কাটা। এখনই লোক পাঠান।"),
    UPS_DEVICE: CauseInfo("UPS or its device failed", "Check the UPS", "লাইন ঠিক আছে, UPS বা তার ডিভাইস নষ্ট। চেক করুন।"),
    UPSTREAM: CauseInfo("Cut off by the area before it", "Fix the area before it first", "আগের এলাকার সমস্যায় বন্ধ। আগে সেটা ঠিক করুন।"),
    CORE: CauseInfo("Main uplink or this server is offline", "Check the main office first", "মেইন লাইন বা সার্ভার বন্ধ। আগে অফিস চেক করুন।"),
    UNKNOWN: CauseInfo("Not enough evidence", "Call the area to confirm", "কারণ নিশ্চিত না। ফোন করে জেনে নিন।"),
}

# what a technician can report as the real cause
CONFIRMABLE = (POWER, BATTERY, FIBER, UPS_DEVICE)


@dataclass(frozen=True)
class AreaSignals:
    id: int
    parent_id: Optional[int]
    mains: Optional[bool]  # True = answers, False = down, None = no such device / paused
    ups: Optional[bool]

    @property
    def cut_off(self) -> bool:
        """Something is known to be down and nothing answers."""
        known = [s for s in (self.mains, self.ups) if s is not None]
        return bool(known) and not any(known)


def _parent_cut_off(area: AreaSignals, areas: dict[int, AreaSignals]) -> bool:
    seen = {area.id}
    parent = areas.get(area.parent_id) if area.parent_id is not None else None
    while parent is not None and parent.id not in seen:
        if parent.cut_off:
            return True
        seen.add(parent.id)
        parent = areas.get(parent.parent_id) if parent.parent_id is not None else None
    return False


def diagnose(area: AreaSignals, areas: dict[int, AreaSignals], previous: str) -> tuple[str, str]:
    """Returns (cause, evidence). `previous` is the cause already established for this area."""
    if not area.cut_off:
        if area.mains is False:
            return POWER, "The device without a UPS is down, the one on the UPS still answers."
        if area.ups is False:
            return UPS_DEVICE, "The device without a UPS answers, so power and line are fine."
        return OK, ""

    if _parent_cut_off(area, areas):
        return UPSTREAM, "An area between this one and the main office is also unreachable."
    if previous in (POWER, BATTERY):
        return BATTERY, "Power was already out, then the UPS device went silent too."
    roots = [a for a in areas.values() if a.parent_id is None and (a.mains, a.ups) != (None, None)]
    if len(roots) >= 2 and all(r.cut_off for r in roots):
        return CORE, "Every area went silent, which points to the main uplink, not to one area."
    if area.mains is None or area.ups is None:
        return UNKNOWN, "Only one device is set up here, so power and fiber look the same."
    if previous == UPS_DEVICE:
        return UNKNOWN, "The UPS device was already dead, so power and fiber look the same."
    if previous == UPSTREAM:
        return UNKNOWN, "Still silent after the area before it came back."
    return FIBER, "Both devices went silent together. A power cut would have left the UPS device up."


def spoken(area_name: str, cause: str) -> str:
    if cause == OK:
        return f"{area_name} is back to normal."
    info = CAUSES[cause]
    return f"{area_name}. {info.label}. {info.action}."