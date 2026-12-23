#!/bin/bash
set -euo pipefail
echo "CWD $(readlink /proc/$(pgrep -n livekit-server)/cwd)"
echo "CMD $(tr '\0' ' ' < /proc/$(pgrep -n livekit-server)/cmdline)"
python3 - <<'PY'
from pathlib import Path
p = Path("/home/masa/livekit-first-test/livekit.test.yaml")
print("CONFIG", p, "exists", p.exists())
if p.exists():
    for line in p.read_text().splitlines():
        if any(k in line for k in ("port:", "rtc:", "tcp_port", "node_ip", "stun", "external", "port_range", "bind_addresses", "use_external")):
            print(line)
PY
echo "---LOG---"
python3 - <<'PY'
from pathlib import Path
p = Path("/home/masa/livekit-first-test/livekit.server.log")
if not p.exists():
    print("nolog")
    raise SystemExit
need = ("RM_9fwNK8naFiSA", "RM_EiLVSLp8bxav", "publisherCandidates", "participant closing", "starting RTC session")
for line in p.read_text(errors="replace").splitlines()[-400:]:
    if any(token in line for token in need):
        # keep this short: drop giant SDP blobs
        if "participantInit" in line:
            idx = line.find("participantInit")
            print(line[:idx+40], "...[sdp omitted]...")
        elif "ICE candidate pair stats" in line:
            print(line[:500], "...[truncated]...")
        else:
            print(line[:1200])
PY
