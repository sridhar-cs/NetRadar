from datetime import datetime, timezone
import json
import re
import socket
import time
import urllib.error
import urllib.request

import psutil



# Paste your Firebase Realtime Database URL below (no trailing slash needed)
FIREBASE_DB_URL = "https://netrader-live-default-rtdb.asia-southeast1.firebasedatabase.app/"
INTERVAL_SECONDS = 2
MAX_CONNECTIONS = 12


def sanitize_key(value: str, fallback: str) -> str:
    cleaned = re.sub(r"[.#$\[\]/]+", "_", value.strip())
    return cleaned or fallback


def get_protocol(port: int, sock_type: int) -> str:
    if port == 443:
        return "HTTPS"
    if port == 80:
        return "HTTP"
    if port == 53:
        return "DNS"
    if sock_type == socket.SOCK_DGRAM:
        return "UDP"
    return "TCP"


def get_process_name(pid: int | None, cache: dict[int, str]) -> str:
    if pid is None:
        return "Unknown"
    if pid in cache:
        return cache[pid]
    try:
        name = psutil.Process(pid).name() or "Unknown"
    except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess, OSError, TypeError, ValueError):
        name = "Unknown"
    cache[pid] = name
    return name


def get_active_connections(limit: int = MAX_CONNECTIONS) -> list[dict]:
    connections: list[dict] = []
    try:
        inet_conns = psutil.net_connections(kind="inet")
    except (psutil.AccessDenied, PermissionError, OSError, RuntimeError):
        return connections

    pid_cache: dict[int, str] = {}

    for conn in inet_conns:
        if not conn.raddr:
            continue

        src = conn.laddr.ip if conn.laddr else "0.0.0.0"
        dst = conn.raddr.ip
        port = conn.raddr.port
        protocol = get_protocol(port, conn.type)
        status = "OK" if conn.status == psutil.CONN_ESTABLISHED else "FLAGGED"
        process = get_process_name(conn.pid, pid_cache)

        connections.append(
            {
                "src": src,
                "dst": dst,
                "port": port,
                "protocol": protocol,
                "status": status,
                "process": process,
            }
        )

        if len(connections) >= limit:
            break

    return connections


def push_to_firebase(url: str, payload: dict) -> None:
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json"},
        method="PUT",
    )
    with urllib.request.urlopen(req, timeout=5) as resp:
        resp.read()


def main() -> None:
    print("=== NetRadar Cloud Lab Agent ===")
    default_room = "LAB-1"
    default_device = socket.gethostname()

    room_input = input(f"Room Code [{default_room}]: ").strip()
    device_input = input(f"Device Name [{default_device}]: ").strip()

    room_code = sanitize_key((room_input or default_room).upper(), default_room)
    device_name = sanitize_key(device_input or default_device, default_device)

    db_url = FIREBASE_DB_URL.strip().rstrip("/")
    if not db_url or "PASTE_YOUR_DATABASE_URL_HERE" in db_url:
        print("\n[ERROR] Please set FIREBASE_DB_URL at the top of agent/netradar_agent.py first.")
        return

    endpoint = f"{db_url}/rooms/{room_code}/devices/{device_name}.json"
    print(f"\nStreaming every {INTERVAL_SECONDS}s as '{device_name}' in room '{room_code}'")
    print(f"Target: {endpoint}")
    print("Press Ctrl+C to stop.\n")

    prev_counters = psutil.net_io_counters()
    prev_time = time.monotonic()

    try:
        while True:
            time.sleep(INTERVAL_SECONDS)

            curr_counters = psutil.net_io_counters()
            curr_time = time.monotonic()
            elapsed = max(curr_time - prev_time, 1e-6)

            dl_bytes = max(0, curr_counters.bytes_recv - prev_counters.bytes_recv)
            ul_bytes = max(0, curr_counters.bytes_sent - prev_counters.bytes_sent)

            download_mbps = round((dl_bytes * 8) / (elapsed * 1_000_000), 2)
            upload_mbps = round((ul_bytes * 8) / (elapsed * 1_000_000), 2)
            total_packets = curr_counters.packets_recv + curr_counters.packets_sent

            prev_counters = curr_counters
            prev_time = curr_time

            now_local = datetime.now()
            now_utc = datetime.now(timezone.utc)
            connections = get_active_connections(limit=MAX_CONNECTIONS)

            payload = {
                "deviceName": device_name,
                "roomCode": room_code,
                "time": now_local.strftime("%H:%M:%S"),
                "download": download_mbps,
                "upload": upload_mbps,
                "totalPackets": total_packets,
                "connections": connections,
                "lastSeen": now_utc.isoformat(),
            }

            try:
                push_to_firebase(endpoint, payload)
                print(
                    f"[{payload['time']}] DL: {download_mbps:6.2f} Mbps | "
                    f"UL: {upload_mbps:6.2f} Mbps | Pkts: {total_packets} | "
                    f"Conns: {len(connections)} -> OK"
                )
            except (urllib.error.URLError, TimeoutError, OSError) as exc:
                print(f"[{payload['time']}] Failed to push update: {exc}")
    except KeyboardInterrupt:
        print("\nAgent stopped.")


if __name__ == "__main__":
    main()
