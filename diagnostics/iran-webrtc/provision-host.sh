#!/bin/bash
# Takineo LiveKit production installer for AlmaLinux 9 (dnf + firewalld).
# Run on the host as root after copying the linux amd64 tarball:
#   sudo bash /home/masa/livekit-provision/provision-host.sh
# Host cannot reach GitHub; download on Windows via gh-proxy then scp:
#   curl.exe -L --fail -o livekit_1.13.6_linux_amd64.tar.gz "https://gh-proxy.com/https://github.com/livekit/livekit/releases/download/v1.13.6/livekit_1.13.6_linux_amd64.tar.gz"
#   scp -o BatchMode=yes livekit_1.13.6_linux_amd64.tar.gz provision-host.sh takineo-livekit:~/livekit-provision/
set -euo pipefail

DOMAIN="livekit.talkinu.com"
PUBLIC_IP="87.107.10.158"
WEBHOOK_URL="https://takineo-app.netlify.app/api/webhooks/live-session"
STAGE_DIR="/home/masa/livekit-provision"
KEYS_FILE="${STAGE_DIR}/api.keys"
TARBALL="${STAGE_DIR}/livekit_1.13.6_linux_amd64.tar.gz"
BIN_SRC="${STAGE_DIR}/livekit-server"
CONFIG_DIR="/etc/livekit"
CERT_DIR="${CONFIG_DIR}/certs"
UNIT_PATH="/etc/systemd/system/livekit.service"
HOOK_PATH="/etc/letsencrypt/renewal-hooks/deploy/livekit-reload.sh"

if [[ "$(id -u)" -ne 0 ]]; then
  echo "ERROR: run as root: sudo bash ${STAGE_DIR}/provision-host.sh" >&2
  exit 1
fi

if [[ ! -x "${BIN_SRC}" ]]; then
  if [[ ! -f "${TARBALL}" ]]; then
    echo "ERROR: missing LiveKit tarball ${TARBALL}" >&2
    exit 1
  fi
  tar -xzf "${TARBALL}" -C "${STAGE_DIR}"
fi
chmod 0755 "${BIN_SRC}"

if [[ ! -s "${KEYS_FILE}" ]]; then
  "${BIN_SRC}" generate-keys > "${KEYS_FILE}"
  chmod 600 "${KEYS_FILE}"
  chown masa:masa "${KEYS_FILE}" || true
fi

API_KEY="$(awk -F': ' '/^API Key:/{print $2}' "${KEYS_FILE}" | tr -d '\r' | head -n1)"
API_SECRET="$(awk -F': ' '/^API Secret:/{print $2}' "${KEYS_FILE}" | tr -d '\r' | head -n1)"
if [[ -z "${API_KEY}" || -z "${API_SECRET}" ]]; then
  echo "ERROR: could not parse API Key/Secret from ${KEYS_FILE}" >&2
  exit 1
fi

echo "==> firewalld (permanent)"
systemctl enable --now firewalld
ZONE="$(firewall-cmd --get-default-zone)"
firewall-cmd --permanent --zone="${ZONE}" --add-port=80/tcp
firewall-cmd --permanent --zone="${ZONE}" --add-port=443/tcp
firewall-cmd --permanent --zone="${ZONE}" --add-port=7880/tcp
firewall-cmd --permanent --zone="${ZONE}" --add-port=7881/tcp
firewall-cmd --permanent --zone="${ZONE}" --add-port=3478/udp
firewall-cmd --permanent --zone="${ZONE}" --add-port=50000-60000/udp
firewall-cmd --reload
echo "zone=${ZONE}"
firewall-cmd --zone="${ZONE}" --list-ports

echo "==> packages (certbot via dnf/epel, then pip fallback)"
install_certbot() {
  if command -v certbot >/dev/null 2>&1; then
    return 0
  fi
  dnf install -y epel-release || true
  dnf install -y certbot && return 0
  dnf install -y python3-pip
  python3 -m pip install --upgrade pip
  python3 -m pip install certbot
}

install_certbot

echo "==> Let's Encrypt ${DOMAIN}"
if [[ ! -f "/etc/letsencrypt/live/${DOMAIN}/fullchain.pem" ]]; then
  certbot certonly --standalone --non-interactive --agree-tos \
    --register-unsafely-without-email \
    --preferred-challenges http \
    -d "${DOMAIN}"
fi

id livekit >/dev/null 2>&1 || useradd --system --home-dir /var/lib/livekit --create-home --shell /sbin/nologin livekit
install -d -m 0750 -o livekit -g livekit "${CONFIG_DIR}" "${CERT_DIR}" /var/lib/livekit
install -m 0755 -o root -g root "${BIN_SRC}" /usr/local/bin/livekit-server
setcap cap_net_bind_service=+ep /usr/local/bin/livekit-server || true

copy_certs() {
  install -m 0640 -o livekit -g livekit "/etc/letsencrypt/live/${DOMAIN}/fullchain.pem" "${CERT_DIR}/fullchain.pem"
  install -m 0640 -o livekit -g livekit "/etc/letsencrypt/live/${DOMAIN}/privkey.pem" "${CERT_DIR}/privkey.pem"
  if command -v restorecon >/dev/null 2>&1; then
    restorecon -Rv "${CERT_DIR}" /usr/local/bin/livekit-server "${CONFIG_DIR}" || true
  fi
}
copy_certs

install -d -m 0755 "$(dirname "${HOOK_PATH}")"
cat > "${HOOK_PATH}" <<'HOOK'
#!/bin/bash
set -euo pipefail
DOMAIN="livekit.talkinu.com"
CERT_DIR="/etc/livekit/certs"
install -m 0640 -o livekit -g livekit "/etc/letsencrypt/live/${DOMAIN}/fullchain.pem" "${CERT_DIR}/fullchain.pem"
install -m 0640 -o livekit -g livekit "/etc/letsencrypt/live/${DOMAIN}/privkey.pem" "${CERT_DIR}/privkey.pem"
restorecon -Rv "${CERT_DIR}" >/dev/null 2>&1 || true
systemctl reload livekit.service 2>/dev/null || systemctl restart livekit.service
HOOK
chmod 0755 "${HOOK_PATH}"

YAML_SECRET="${API_SECRET//\'/\'\'}"

cat > "${CONFIG_DIR}/livekit.yaml" <<YAML
port: 7880
bind_addresses:
  - "0.0.0.0"
log_level: info
development: false
rtc:
  port_range_start: 50000
  port_range_end: 60000
  tcp_port: 7881
  use_external_ip: false
  node_ip: ${PUBLIC_IP}
  stun_servers:
    - ${DOMAIN}:3478
turn:
  enabled: true
  domain: ${DOMAIN}
  tls_port: 443
  udp_port: 3478
  cert_file: ${CERT_DIR}/fullchain.pem
  key_file: ${CERT_DIR}/privkey.pem
keys:
  ${API_KEY}: '${YAML_SECRET}'
webhook:
  api_key: ${API_KEY}
  urls:
    - ${WEBHOOK_URL}
YAML
chown livekit:livekit "${CONFIG_DIR}/livekit.yaml"
chmod 0600 "${CONFIG_DIR}/livekit.yaml"
install -m 0600 -o root -g livekit "${KEYS_FILE}" "${CONFIG_DIR}/api.env"

cat > "${UNIT_PATH}" <<'UNIT'
[Unit]
Description=LiveKit SFU (production)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=livekit
Group=livekit
ExecStart=/usr/local/bin/livekit-server --config /etc/livekit/livekit.yaml
Restart=always
RestartSec=3
LimitNOFILE=500000
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
NoNewPrivileges=true
WorkingDirectory=/var/lib/livekit

[Install]
WantedBy=multi-user.target
UNIT

if command -v restorecon >/dev/null 2>&1; then
  restorecon -Rv /usr/local/bin/livekit-server "${CONFIG_DIR}" "${UNIT_PATH}" || true
fi

systemctl daemon-reload
systemctl enable --now livekit.service
sleep 2
systemctl is-active livekit.service
/usr/local/bin/livekit-server --version || true
ss -tulpn | grep -E ':443|:7880|:7881|:3478' || true
echo "==> done. cert: /etc/letsencrypt/live/${DOMAIN}/"
echo "==> copy ${KEYS_FILE} off-host into gitignored diagnostics/iran-webrtc/config.local.json"
certbot certificates || true
