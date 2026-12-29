import asyncio
from datetime import datetime
import ipaddress
import json
import socket
import time
import urllib.request

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
import psutil

app = FastAPI(title="NetRadar Backend")

geo_cache: dict[str, dict[str, str]] = {}

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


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


def get_ip_info(ip: str) -> dict[str, str]:
    if not ip:
        return {"country": "--", "isp": "Unknown"}

    try:
        addr = ipaddress.ip_address(ip)
        if addr.is_private or addr.is_loopback or addr.is_link_local or addr.is_reserved or addr.is_unspecified:
            return {"country": "Local", "isp": "Private Network"}
    except ValueError:
        if ip.startswith(("127.", "192.168.", "10.", "::1")):
            return {"country": "Local", "isp": "Private Network"}

    if ip in geo_cache:
        return geo_cache[ip]

    url = f"http://ip-api.com/json/{ip}?fields=status,countryCode,isp"
    try:
        with urllib.request.urlopen(url, timeout=1.5) as response:
            data = json.loads(response.read().decode("utf-8"))
        if data.get("status") == "success":
            info = {
                "country": data.get("countryCode") or "--",
                "isp": data.get("isp") or "Unknown",
            }
        else:
            info = {"country": "--", "isp": "Unknown"}
    except Exception:
        info = {"country": "--", "isp": "Unknown"}

    geo_cache[ip] = info
    return info


def get_active_connections(limit: int = 15) -> list[dict]:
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
        ip_info = get_ip_info(dst)

        connections.append(
            {
                "src": src,
                "dst": dst,
                "port": port,
                "protocol": protocol,
                "status": status,
                "process": process,
                "country": ip_info["country"],
                "isp": ip_info["isp"],
            }
        )

        if len(connections) >= limit:
            break

    return connections


def get_per_nic_counters() -> dict:
    try:
        return psutil.net_io_counters(pernic=True) or {}
    except (psutil.AccessDenied, PermissionError, OSError, RuntimeError):
        return {}


@app.get("/")
def health_check() -> dict:
    return {"status": "NetRadar Backend is running"}


@app.get("/interfaces")
def list_interfaces() -> dict:
    counters = get_per_nic_counters()
    return {"interfaces": list(counters.keys())}


@app.websocket("/ws/traffic")
async def traffic_websocket(websocket: WebSocket) -> None:
    await websocket.accept()
    selected_interface = websocket.query_params.get("interface") or "ALL"

    prev_per_nic = get_per_nic_counters()
    prev_time = time.monotonic()

    try:
        while True:
            await asyncio.sleep(1)

            curr_per_nic = get_per_nic_counters()
            curr_time = time.monotonic()
            elapsed = max(curr_time - prev_time, 1e-6)

            interfaces = list(curr_per_nic.keys())
            per_interface_stats: dict[str, dict] = {}
            total_dl_bytes = 0
            total_ul_bytes = 0
            total_packets_all = 0

            for name, curr in curr_per_nic.items():
                prev = prev_per_nic.get(name)
                if prev is not None:
                    dl_bytes = max(0, curr.bytes_recv - prev.bytes_recv)
                    ul_bytes = max(0, curr.bytes_sent - prev.bytes_sent)
                else:
                    dl_bytes = 0
                    ul_bytes = 0

                pkt_count = curr.packets_recv + curr.packets_sent
                per_interface_stats[name] = {
                    "download": round((dl_bytes * 8) / (elapsed * 1_000_000), 2),
                    "upload": round((ul_bytes * 8) / (elapsed * 1_000_000), 2),
                    "totalPackets": pkt_count,
                }

                total_dl_bytes += dl_bytes
                total_ul_bytes += ul_bytes
                total_packets_all += pkt_count

            if selected_interface != "ALL" and selected_interface in per_interface_stats:
                active_stats = per_interface_stats[selected_interface]
                download_mbps = active_stats["download"]
                upload_mbps = active_stats["upload"]
                total_packets = active_stats["totalPackets"]
            else:
                download_mbps = round((total_dl_bytes * 8) / (elapsed * 1_000_000), 2)
                upload_mbps = round((total_ul_bytes * 8) / (elapsed * 1_000_000), 2)
                total_packets = total_packets_all

            prev_per_nic = curr_per_nic
            prev_time = curr_time

            payload = {
                "time": datetime.now().strftime("%H:%M:%S"),
                "interface": selected_interface if selected_interface in per_interface_stats else "ALL",
                "interfaces": interfaces,
                "download": download_mbps,
                "upload": upload_mbps,
                "totalPackets": total_packets,
                "perInterface": per_interface_stats,
                "connections": await asyncio.to_thread(get_active_connections, 15),
            }

            await websocket.send_json(payload)
    except WebSocketDisconnect:
        return
    except Exception:
        return
