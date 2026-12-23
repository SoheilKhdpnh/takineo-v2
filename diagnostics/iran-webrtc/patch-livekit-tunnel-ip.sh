#!/bin/bash
# Point this first-test LiveKit at the Windows LAN ICE address.
set -euo pipefail

CONFIG="/home/masa/livekit-first-test/livekit.test.yaml"
LOG="/home/masa/livekit-first-test/livekit.server.log"
PIDFILE="/home/masa/livekit-first-test/livekit.server.pid"
NODE_IP="${1:-192.168.43.141}"

python3 - "$CONFIG" "$NODE_IP" <<'PY'
from pathlib import Path
import sys

path = Path(sys.argv[1])
node_ip = sys.argv[2]
text = path.read_text()
for old in ("10.255.255.1", "127.0.0.1"):
    text = text.replace(f"node_ip: {old}", f"node_ip: {node_ip}")
if f"node_ip: {node_ip}" not in text:
    raise SystemExit(f"node_ip was not updated in {path}")
path.write_text(text)
for line in path.read_text().splitlines():
    if any(token in line for token in (
        "rtc:",
        "tcp_port",
        "node_ip",
        "stun",
        "external",
        "port_range",
    )):
        print(line)
PY

pkill -f "/usr/local/bin/livekit-server --config ${CONFIG}" || true
sleep 1
nohup /usr/local/bin/livekit-server --config "${CONFIG}" >> "${LOG}" 2>&1 &
echo $! > "${PIDFILE}"
sleep 2
pgrep -a livekit
ss -ltn | grep -E "7880|7881"
