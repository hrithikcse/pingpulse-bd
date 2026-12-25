"""ICMP echo (ping) and TCP handshake probes.

Ping builds the ICMP packet itself. That needs either root (raw socket) or an OS that
allows unprivileged ICMP sockets; where neither works (e.g. Windows without admin) it
falls back to the system `ping` command.
"""

import asyncio
import os
import platform
import re
import select
import socket
import struct
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor

ECHO_REPLY, UNREACHABLE, ECHO_REQUEST, TIME_EXCEEDED = 0, 3, 8, 11
PACKETS = 3  # one lost packet is normal; a link only counts as down when all are lost

# Own pool: a cut link holds a thread for the whole timeout, which must not starve the DB work
_pool = ThreadPoolExecutor(max_workers=100, thread_name_prefix="ping")


class ProbeError(Exception):
    """Human-readable reason why the target did not answer."""


def checksum(data: bytes) -> int:
    """RFC 1071 internet checksum."""
    if len(data) % 2:
        data += b"\0"
    total = sum(struct.unpack(f"!{len(data) // 2}H", data))
    while total >> 16:
        total = (total & 0xFFFF) + (total >> 16)
    return ~total & 0xFFFF


def build_echo_request(ident: int, seq: int, payload: bytes) -> bytes:
    header = struct.pack("!BBHHH", ECHO_REQUEST, 0, 0, ident, seq)
    return struct.pack("!BBHHH", ECHO_REQUEST, 0, checksum(header + payload), ident, seq) + payload


def _strip_ip_header(packet: bytes) -> bytes:
    return packet[(packet[0] & 0x0F) * 4 :] if packet and packet[0] >> 4 == 4 else packet


def _open_socket() -> tuple[socket.socket, bool]:
    try:
        return socket.socket(socket.AF_INET, socket.SOCK_RAW, socket.IPPROTO_ICMP), True
    except PermissionError:
        return socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_ICMP), False


def _icmp_ping(sock: socket.socket, raw: bool, ip: str, timeout: float) -> float:
    ident = int.from_bytes(os.urandom(2), "big")
    token = os.urandom(16)
    sent: dict[int, float] = {}
    begin = time.perf_counter()
    gap = min(0.4, timeout / (PACKETS + 1))

    while True:
        now = time.perf_counter()
        if len(sent) < PACKETS and now - begin >= gap * len(sent):
            seq = len(sent) + 1
            sent[seq] = time.perf_counter()
            try:
                sock.sendto(build_echo_request(ident, seq, token), (ip, 0))
            except OSError as exc:
                raise ProbeError(f"No route to host ({exc.strerror or exc})") from exc
        remaining = begin + timeout - now
        if remaining <= 0:
            raise ProbeError(f"No ping reply ({PACKETS} packets lost)")
        next_send = begin + gap * len(sent) - now if len(sent) < PACKETS else remaining
        if not select.select([sock], [], [], max(0.0, min(remaining, next_send)))[0]:
            continue

        packet, sender = sock.recvfrom(2048)
        arrived = time.perf_counter()
        icmp = _strip_ip_header(packet)
        if len(icmp) < 8:
            continue
        kind, _code, _sum, got_ident, seq = struct.unpack("!BBHHH", icmp[:8])
        # The kernel rewrites the ident on unprivileged sockets, so the random token identifies us
        if kind == ECHO_REPLY and icmp[8:24] == token and seq in sent:
            return (arrived - sent[seq]) * 1000
        # A router on the way may tell us the target is unreachable, quoting our packet
        if raw and kind in (UNREACHABLE, TIME_EXCEEDED):
            quoted = _strip_ip_header(icmp[8:])
            if len(quoted) >= 8 and struct.unpack("!H", quoted[4:6])[0] == ident:
                raise ProbeError(f"Host unreachable (reported by {sender[0]})")


def _system_ping(ip: str, timeout: float) -> float:
    system = platform.system()
    if system == "Windows":
        cmd = ["ping", "-n", str(PACKETS), "-w", str(int(timeout * 1000 / PACKETS)), ip]
    else:
        wait = str(int(timeout * 1000)) if system == "Darwin" else str(max(1, round(timeout)))
        cmd = ["ping", "-c", "1", "-W", wait, ip]
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        out = subprocess.run(
            cmd, capture_output=True, text=True, errors="replace", timeout=timeout + 5, creationflags=flags
        ).stdout
    except FileNotFoundError as exc:
        raise ProbeError("Cannot ping: run as root or install the ping command") from exc
    except subprocess.TimeoutExpired as exc:
        raise ProbeError("No ping reply") from exc
    # Windows exits with 0 even for "Destination host unreachable"; only real replies carry a TTL
    reply = re.search(r"[=<]\s*([\d.]+)\s*ms.*ttl=|ttl=.*?[=<]\s*([\d.]+)\s*ms", out, re.IGNORECASE)
    if not reply:
        raise ProbeError("Host unreachable" if "unreachable" in out.lower() else "No ping reply")
    return float(reply.group(1) or reply.group(2))


def _resolve(host: str) -> str:
    try:
        return socket.getaddrinfo(host, None, socket.AF_INET)[0][4][0]
    except OSError as exc:
        raise ProbeError("DNS Resolution Failed (host not found)") from exc


def ping_sync(host: str, timeout: float) -> float:
    ip = _resolve(host)
    try:
        sock, raw = _open_socket()
    except OSError:
        return _system_ping(ip, timeout)
    with sock:
        return _icmp_ping(sock, raw, ip, timeout)


async def ping(host: str, timeout: float) -> float:
    """Round-trip time in ms. Raises ProbeError when the host does not answer."""
    return await asyncio.get_running_loop().run_in_executor(_pool, ping_sync, host, timeout)


async def tcp_connect(host: str, port: int, timeout: float) -> float:
    """Time of the TCP three-way handshake in ms."""
    start = time.perf_counter()
    _reader, writer = await asyncio.wait_for(asyncio.open_connection(host, port), timeout)
    elapsed = (time.perf_counter() - start) * 1000
    writer.close()
    return elapsed
