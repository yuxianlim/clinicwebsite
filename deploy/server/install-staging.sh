#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

test "$(id -u)" = 0

install_dir=/opt/aven-staging
config_dir=/etc/aven-staging
env_file="$install_dir/.env.staging"
incoming="$config_dir/env.incoming"
credentials="$config_dir/generated-credentials"

test -f "$incoming"
getent group aven-deploy >/dev/null || groupadd --system aven-deploy
id aven-deploy >/dev/null 2>&1 || useradd --system --gid aven-deploy --home-dir /var/lib/aven-deploy --shell /usr/sbin/nologin aven-deploy
install -d -m 0750 -o aven-deploy -g aven-deploy "$install_dir"
install -d -m 0750 -o 1001 -g aven-deploy "$install_dir/state"
install -d -m 0700 -o 1001 -g aven-deploy "$install_dir/state/backups"
install -m 0600 -o aven-deploy -g aven-deploy "$incoming" "$env_file"

set_value() {
  python3 - "$env_file" "$1" "$2" <<'PY'
import os, pathlib, sys, tempfile
p, key, value = pathlib.Path(sys.argv[1]), sys.argv[2], sys.argv[3]
lines = p.read_text(encoding='utf-8').splitlines()
replacement = f'{key}={value}'
found = False
for index, line in enumerate(lines):
    if line.startswith(key + '='):
        lines[index] = replacement
        found = True
if not found:
    lines.append(replacement)
fd, temporary = tempfile.mkstemp(prefix='.env.staging.', dir=p.parent, text=True)
with os.fdopen(fd, 'w', encoding='utf-8') as output:
    output.write('\n'.join(lines) + '\n')
os.chmod(temporary, 0o600)
os.replace(temporary, p)
PY
}

value_of() { sed -n "s/^$1=//p" "$env_file" | tail -n 1; }
is_missing() { local value; value="$(value_of "$1")"; test -z "$value" || [[ "$value" == *REPLACE* ]] || [[ "$value" == *changeme* ]]; }

[[ "$(value_of STRIPE_SECRET_KEY)" == sk_test_* ]]
[[ "$(value_of STRIPE_PUBLISHABLE_KEY)" == pk_test_* ]]
[[ "$(value_of STRIPE_WEBHOOK_SECRET)" == whsec_* ]]
if is_missing CLINIC_ADMIN_EMAIL; then
  echo 'CLINIC_ADMIN_EMAIL must be set in the incoming staging environment.' >&2
  exit 1
fi

basic_user="$(value_of STAGING_BASIC_AUTH_USER)"
if test -z "$basic_user" || [[ "$basic_user" == *REPLACE* ]]; then basic_user=aven; fi
basic_password="$(openssl rand -hex 18)"
admin_password="$(openssl rand -hex 24)"
totp_secret="$(python3 - <<'PY'
import base64, os
print(base64.b32encode(os.urandom(20)).decode().rstrip('='))
PY
)"
session_secret="$(openssl rand -hex 32)"

docker pull caddy:2.10.2-alpine
caddy_image="$(docker image inspect caddy:2.10.2-alpine --format '{{index .RepoDigests 0}}')"
[[ "$caddy_image" == caddy@sha256:* ]]
basic_hash="$(docker run --rm "$caddy_image" caddy hash-password --plaintext "$basic_password")"

set_value CADDY_IMAGE "$caddy_image"
set_value CADDY_BIND_IP 192.168.60.141
set_value CADDY_HOST_PORT 80
set_value STAGING_PUBLIC_ORIGIN https://aven.sean.tcmusa.ai
set_value STAGING_BASIC_AUTH_USER "$basic_user"
set_value STAGING_BASIC_AUTH_HASH "'$basic_hash'"
set_value CLINIC_ADMIN_PASSWORD "$admin_password"
set_value CLINIC_ADMIN_TOTP_SECRET "$totp_secret"
set_value CLINIC_SESSION_SECRET "$session_secret"
chown aven-deploy:aven-deploy "$env_file"
chmod 0600 "$env_file"

cat >"$credentials" <<EOF
STAGING_URL=https://aven.sean.tcmusa.ai
STAGING_BASIC_AUTH_USER=$basic_user
STAGING_BASIC_AUTH_PASSWORD=$basic_password
CLINIC_ADMIN_EMAIL=$(value_of CLINIC_ADMIN_EMAIL)
CLINIC_ADMIN_PASSWORD=$admin_password
CLINIC_ADMIN_TOTP_SECRET=$totp_secret
EOF
chmod 0600 "$credentials"

install -m 0600 -o root -g root "$install_dir/deploy/server/deploy.env.example" "$config_dir/deploy.env"
install -m 0644 -o root -g root "$install_dir/deploy/server/aven-staging-deploy.service" /etc/systemd/system/aven-staging-deploy.service
install -m 0644 -o root -g root "$install_dir/deploy/server/aven-staging-deploy.timer" /etc/systemd/system/aven-staging-deploy.timer
systemctl daemon-reload
echo "Staging configuration installed. Generated credentials: $credentials"
