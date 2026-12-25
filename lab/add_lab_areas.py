"""Adds the lab's devices and areas to a running PingPulse backend.

    python lab/add_lab_areas.py [http://localhost:8000]

Set ADMIN_TOKEN in the environment if the backend uses one.
"""

import json
import os
import sys
import urllib.request

API = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8000").rstrip("/")
AREAS = [("Mirpur", 1, None), ("Pallabi", 2, "Mirpur"), ("Uttara", 3, None)]


def call(path, body=None):
    request = urllib.request.Request(
        API + path,
        data=json.dumps(body).encode() if body else None,
        headers={"Content-Type": "application/json", "X-Admin-Token": os.getenv("ADMIN_TOKEN", "")},
    )
    # local API: never go through a system proxy
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=10) as response:
        return json.load(response)


def main():
    ids = {a["name"]: a["id"] for a in call("/api/areas")}
    for name, n, parent in AREAS:
        if name in ids:
            print(f"{name}: already there")
            continue
        devices = {}
        for kind, last in (("mains", 2), ("ups", 6)):
            devices[kind] = call(
                "/api/monitors",
                {"name": f"{name} {kind}", "url": f"ping://10.99.{n}.{last}", "interval_seconds": 30, "timeout_seconds": 5},
            )["id"]
        ids[name] = call(
            "/api/areas",
            {
                "name": name,
                "parent_id": ids.get(parent),
                "mains_monitor_id": devices["mains"],
                "ups_monitor_id": devices["ups"],
            },
        )["id"]
        print(f"{name}: added")


if __name__ == "__main__":
    main()
