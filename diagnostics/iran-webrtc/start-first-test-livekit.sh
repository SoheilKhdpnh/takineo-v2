#!/bin/bash
# First-test LiveKit/Egress start on takineo-livekit.
# This is a tunnel-friendly start, not production 80/443 routing.
set -euo pipefail

DIR="/home/masa/livekit-first-test"
KEYS="${DIR}/api.keys"
CONFIG="${DIR}/livekit.test.yaml"
EGRESS_SRC="/home/masa/amd-livekit/livekit-egress/config.yaml"
EGRESS_CFG="${DIR}/egress.yaml"
LOG="${DIR}/livekit.server.log"
PIDFILE="${DIR}/livekit.server.pid"

mkdir -p "${DIR}"

if [[ ! -s "${KEYS}" ]]; then
  /usr/local/bin/livekit-server generate-keys > "${KEYS}"
  chmod 600 "${KEYS}"
fi

API_KEY="$(
  awk -F': ' '/^API Key:/{
    gsub("\r", "", $2)
    gsub(/^[[:space:]]+|[[:space:]]+$/, "", $2)
    print $2
    exit
  }' "${KEYS}"
)"
API_SECRET="$(
  awk -F': ' '/^API Secret:/{
    gsub("\r", "", $2)
    gsub(/^[[:space:]]+|[[:space:]]+$/, "", $2)
    print $2
    exit
  }' "${KEYS}"
)"

if [[ -z "${API_KEY}" || -z "${API_SECRET}" ]]; then
  echo "ERROR: could not parse API Key/Secret from ${KEYS}" >&2
  exit 1
fi

if [[ "${API_SECRET}" == *"'"* ]]; then
  echo "ERROR: API secret contains a quote; refusing to interpolate into YAML" >&2
  exit 1
fi

umask 077
cat > "${CONFIG}" <<YAML
# Test-only LiveKit config for an SSH-tunnel first join.
# Chrome discards remote 127.0.0.1 ICE candidates, so advertise a
# non-loopback tunnel IP. Prefer a loopback alias if you can elevate:
#   netsh interface ipv4 add address "Loopback Pseudo-Interface 1" 10.255.255.1 255.255.255.255
#   ssh -L 10.255.255.1:7880:127.0.0.1:7880 -L 10.255.255.1:7881:127.0.0.1:7881 takineo-livekit
# Without admin, bind SSH to this PC's LAN IP and set node_ip to that same IP.
# Not production TLS, TURN, or 80/443 routing.
port: 7880
bind_addresses:
  - "0.0.0.0"
log_level: info
development: false
rtc:
  tcp_port: 7881
  use_external_ip: false
  node_ip: 10.255.255.1
  stun_servers: []
keys:
  ${API_KEY}: '${API_SECRET}'
webhook:
  api_key: ${API_KEY}
  urls:
    - http://127.0.0.1:3000/api/webhooks/live-session
YAML
chmod 600 "${CONFIG}"

if [[ ! -f "${EGRESS_SRC}" ]]; then
  echo "ERROR: missing ${EGRESS_SRC}" >&2
  exit 1
fi

cp "${EGRESS_SRC}" "${EGRESS_CFG}"

if grep -q "YOUR_LIVEKIT_API_KEY" "${EGRESS_CFG}"; then
  python3 - "${EGRESS_CFG}" "${API_KEY}" "${API_SECRET}" <<'PY'
from pathlib import Path
import sys
path = Path(sys.argv[1])
key = sys.argv[2]
secret = sys.argv[3]
text = path.read_text()
text = text.replace("YOUR_LIVEKIT_API_KEY", key)
text = text.replace("YOUR_LIVEKIT_API_SECRET", secret)
path.write_text(text)
PY
  chmod 600 "${EGRESS_CFG}"
  chmod 755 "${DIR}"
  chmod 644 "${EGRESS_CFG}"
fi

if ss -ltn | grep -q ':7880 '; then
  echo "livekit already listening on 7880"
else
  nohup /usr/local/bin/livekit-server --config "${CONFIG}" > "${LOG}" 2>&1 &
  echo $! > "${PIDFILE}"
  sleep 2
fi

if ss -ltn | grep -q ':7880 '; then
  echo "livekit-server: listening on 7880"
else
  echo "ERROR: livekit-server did not bind 7880" >&2
  tail -n 40 "${LOG}" >&2 || true
  exit 1
fi

if docker ps --format '{{.Names}}' | grep -qx 'takineo-egress'; then
  echo "egress container already running"
else
  docker rm -f takineo-egress >/dev/null 2>&1 || true
  docker run -d --name takineo-egress --network host --restart unless-stopped \
    --cap-add SYS_ADMIN \
    -e EGRESS_CONFIG_FILE=/out/egress.yaml \
    -v /home/masa/livekit-first-test:/out \
    livekit/egress >/dev/null
  echo "egress container: started"
fi

echo "livekit-server pid: $(cat "${PIDFILE}" 2>/dev/null || echo unknown)"
echo "egress: $(docker ps --filter name=takineo-egress --format '{{.Status}}')"
echo "keys file: ${KEYS}"
echo "test config: ${CONFIG}"
echo "API key present: yes"
echo "API secret present: yes"
