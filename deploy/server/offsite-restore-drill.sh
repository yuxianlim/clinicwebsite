#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

test "$(id -u)" = 0
: "${CREDENTIALS_DIRECTORY:?systemd credentials are required}"
export RESTIC_REPOSITORY="$(cat "$CREDENTIALS_DIRECTORY/restic_repository")"
export RESTIC_PASSWORD_FILE="$CREDENTIALS_DIRECTORY/restic_password"
command -v restic >/dev/null

drill_root="$(mktemp -d /var/tmp/aven-restore-drill.XXXXXX)"
trap 'rm -rf -- "$drill_root"' EXIT
restic restore latest --tag aven-staging --target "$drill_root"
snapshot="$(find "$drill_root" -type f -name manifest.json -printf '%h\n' | head -1)"
test -n "$snapshot"
docker run --rm --read-only --network none \
  --mount "type=bind,src=$snapshot,dst=/backup,readonly" \
  "${RESTORE_VERIFIER_IMAGE:?Set RESTORE_VERIFIER_IMAGE to the deployed immutable application digest}" \
  node /app/deploy/verify-backup.mjs /backup
printf 'Encrypted off-site restore drill passed for %s\n' "$snapshot"
