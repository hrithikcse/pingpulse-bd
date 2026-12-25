"""Hands-free demo: two pretend devices that fail at random, and a check of what the app says.

    python auto_demo.py

Needs only Python and a running PingPulse backend. Stop with Ctrl+C.
Options: --api http://localhost:8000   --rounds 5  (default: run until stopped)
Set ADMIN_TOKEN in the environment if the backend uses one.
"""

import argparse
import json
import os
import random
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

AREA = "Demo Area"
MEANING = {
    "ok": "Shob thik",
    "power": "Current gese",
    "battery": "Current nai, battery o shesh",
    "fiber": "Fiber kata",
    "ups_device": "UPS er device nosto",
}


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Length", "2")
        self.end_headers()
        self.wfile.write(b"ok")

    def log_message(self, *_args):
        pass


class Server(ThreadingHTTPServer):
    daemon_threads = True
    # On Windows this flag would let two programs share the port without any error
    allow_reuse_address = os.name != "nt"


class Device:
    def __init__(self, name, port):
        self.name, self.port, self.server = name, port, None
        self.url = f"http://127.0.0.1:{port}"

    def on(self):
        if self.server is None:
            self.server = Server(("127.0.0.1", self.port), Handler)
            threading.Thread(target=self.server.serve_forever, args=(0.1,), daemon=True).start()

    def off(self):
        if self.server is not None:
            self.server.shutdown()
            self.server.server_close()
            self.server = None


class Api:
    def __init__(self, base):
        self.base = base.rstrip("/")
        # local API: never go through a system proxy
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def __call__(self, path, body=None):
        request = urllib.request.Request(
            self.base + path,
            data=json.dumps(body).encode() if body else None,
            headers={"Content-Type": "application/json", "X-Admin-Token": os.getenv("ADMIN_TOKEN", "")},
        )
        with self.opener.open(request, timeout=10) as response:
            return json.load(response)


def set_up_area(api, mains, ups):
    """Finds or creates the two monitors and their area. Returns the area id."""
    monitors = {m["url"].rstrip("/"): m["id"] for m in api("/api/monitors")}
    ids = []
    for device in (mains, ups):
        if device.url not in monitors:
            body = {"name": device.name, "url": device.url, "interval_seconds": 30, "timeout_seconds": 5}
            monitors[device.url] = api("/api/monitors", body)["id"]
        ids.append(monitors[device.url])
    for area in api("/api/areas"):
        if [area["mains_monitor_id"], area["ups_monitor_id"]] == ids:
            return area["id"], area["name"]
    area = api("/api/areas", {"name": AREA, "mains_monitor_id": ids[0], "ups_monitor_id": ids[1]})
    return area["id"], area["name"]


def app_says(api, area_id):
    return next((a["cause"] for a in api("/api/areas") if a["id"] == area_id), "area deleted")


def wait_for(api, area_id, cause, seconds):
    """Waits until the app shows `cause`; returns what it shows in the end."""
    deadline = time.monotonic() + seconds
    while True:
        said = app_says(api, area_id)
        if said == cause or time.monotonic() > deadline:
            return said
        time.sleep(1)


def say(text):
    print(f"[{time.strftime('%I:%M:%S %p')}] {text}", flush=True)


def run(api, rounds):
    mains, ups = Device("Current (no UPS)", 9001), Device("Battery (UPS)", 9002)
    mains.on()
    ups.on()
    area_id, area_name = set_up_area(api, mains, ups)
    say(f"Ready. Browser e Areas page kholo, '{area_name}' dekho. Bondho korte Ctrl+C.")
    if wait_for(api, area_id, "ok", 60) != "ok":
        say("App ekhono Normal dekhacche na, tobuo shuru korchi.")

    done = right = 0
    while rounds is None or done < rounds:
        time.sleep(random.uniform(8, 25))
        fault = random.choice(["power", "power", "fiber", "fiber", "battery", "ups_device"])
        print()
        if fault in ("power", "battery"):
            mains.off()
            say("9001 OFF  -> asol ghotona: current gelo")
        elif fault == "fiber":
            mains.off()
            ups.off()
            say("9001 + 9002 OFF  -> asol ghotona: fiber kata")
        else:
            ups.off()
            say("9002 OFF  -> asol ghotona: UPS er device nosto")
        if fault == "battery":
            wait_for(api, area_id, "power", 60)
            time.sleep(random.uniform(3, 10))
            ups.off()
            say("9002 OFF  -> asol ghotona: battery o shesh")

        said = wait_for(api, area_id, fault, 60)
        done += 1
        right += said == fault
        say(f"App bollo: {MEANING.get(said, said)}  [{'THIK' if said == fault else 'BHUL'}]  score {right}/{done}")

        time.sleep(random.uniform(5, 15))
        mains.on()
        ups.on()
        say("Shob ON  -> thik hoye gelo")
        wait_for(api, area_id, "ok", 60)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--api", default="http://localhost:8000")
    parser.add_argument("--rounds", type=int)
    args = parser.parse_args()
    try:
        run(Api(args.api), args.rounds)
    except KeyboardInterrupt:
        print("\nBondho kora holo. Device duita ekhon off, tai app 'Fiber fault' dekhabe.")
    except urllib.error.HTTPError as exc:
        hints = {404: "Backend ta purono version. Notun zip er backend chalao.", 401: "ADMIN_TOKEN set koro."}
        sys.exit(f"API error {exc.code}. {hints.get(exc.code, '')}")
    except urllib.error.URLError:
        sys.exit(f"Backend paowa jacche na: {args.api}. Age backend chalao.")
    except OSError as exc:
        sys.exit(f"Port 9001 ba 9002 age thekei cholche. Purono http.server window gulo bondho koro. ({exc})")


if __name__ == "__main__":
    main()
