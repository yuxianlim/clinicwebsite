#!/usr/bin/env bash
set -Eeuo pipefail

test "$(id -u)" = 0

proxy_ip="${AVEN_PROXY_IP:?Set AVEN_PROXY_IP to the trusted HTTPS proxy address}"
ssh_cidr="${AVEN_SSH_CIDR:?Set AVEN_SSH_CIDR to the administrative network}"
health_cidr="${AVEN_HEALTH_CIDR:-172.18.0.0/16}"

ssh_client_ip="${SSH_CONNECTION%% *}"
test -n "$ssh_client_ip" || {
  echo "Refusing to alter the firewall outside an active SSH session." >&2
  exit 1
}
python3 - "$ssh_client_ip" "$ssh_cidr" <<'PY'
import ipaddress
import sys

client = ipaddress.ip_address(sys.argv[1])
network = ipaddress.ip_network(sys.argv[2], strict=False)
if client not in network:
    raise SystemExit(
        f"Refusing to enable UFW: current SSH client {client} is not inside {network}."
    )
PY

install -m 0644 -o root -g root deploy/server/sshd-aven-hardening.conf \
  /etc/ssh/sshd_config.d/60-aven-hardening.conf
sshd -t
systemctl reload ssh

apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends fail2ban ufw
install -m 0644 -o root -g root deploy/server/fail2ban-aven.local \
  /etc/fail2ban/jail.d/aven.local

ufw default deny incoming
ufw default allow outgoing
ufw allow from "$ssh_cidr" to any port 22 proto tcp comment 'Aven administrative SSH'
ufw allow from "$proxy_ip" to any port 80 proto tcp comment 'Aven trusted HTTPS proxy'
ufw allow from "$health_cidr" to any port 9180 proto tcp comment 'Aven container health probes'
ufw --force enable

systemctl enable --now fail2ban
fail2ban-client reload
ufw status verbose
fail2ban-client status sshd
