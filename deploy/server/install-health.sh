#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
test "$(id -u)" = 0

install -m 0750 -o root -g root /tmp/aven-staging-health.py /opt/aven-staging/deploy/server/aven-staging-health.py
install -m 0644 -o root -g root /tmp/aven-staging-health.service /etc/systemd/system/aven-staging-health.service
install -m 0640 -o root -g aven-deploy /tmp/container-backup.mjs /opt/aven-staging/deploy/container-backup.mjs

health_env=/etc/aven-staging/health.env
if test ! -s "$health_env"; then
  printf 'AVEN_HEALTH_TOKEN=%s\n' "$(openssl rand -hex 32)" >"$health_env"
  chmod 0600 "$health_env"
fi
token="$(sed -n 's/^AVEN_HEALTH_TOKEN=//p' "$health_env")"
test "${#token}" -ge 32

python3 - /opt/aven-staging/.env.staging "$token" <<'PY'
import os, pathlib, sys, tempfile
p, token = pathlib.Path(sys.argv[1]), sys.argv[2]
values = {
    'UBUNTU_HOST_HEALTH_URL': 'http://192.168.60.141:9180/ubuntu',
    'UBUNTU_HOST_HEALTH_TOKEN': token,
    'DATABASE_SERVER_HEALTH_URL': 'http://192.168.60.141:9180/database',
    'DATABASE_SERVER_HEALTH_TOKEN': token,
}
lines = p.read_text(encoding='utf-8').splitlines()
for key, value in values.items():
    replacement = f'{key}={value}'
    for index, line in enumerate(lines):
        if line.startswith(key + '='):
            lines[index] = replacement
            break
    else:
        lines.append(replacement)
fd, temporary = tempfile.mkstemp(prefix='.env.staging.', dir=p.parent, text=True)
with os.fdopen(fd, 'w', encoding='utf-8') as output:
    output.write('\n'.join(lines) + '\n')
os.chmod(temporary, 0o600)
os.replace(temporary, p)
PY
chown aven-deploy:aven-deploy /opt/aven-staging/.env.staging

systemctl daemon-reload
systemctl enable --now aven-staging-health.service
systemctl is-active --quiet aven-staging-health.service
sudo -u aven-deploy bash -c 'cd /opt/aven-staging && docker compose --env-file .env.staging -f compose.staging.yml up -d --force-recreate app caddy --wait --wait-timeout 120'
