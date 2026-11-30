#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

test "$(id -u)" = 0
: "${CREDENTIALS_DIRECTORY:?systemd credentials are required}"
repository_file="$CREDENTIALS_DIRECTORY/restic_repository"
password_file="$CREDENTIALS_DIRECTORY/restic_password"
monitoring_token_file="$CREDENTIALS_DIRECTORY/monitoring_token"
test -s "$repository_file"
test -s "$password_file"
export RESTIC_REPOSITORY="$(cat "$repository_file")"
export RESTIC_PASSWORD_FILE="$password_file"
[[ "$RESTIC_REPOSITORY" != *REPLACE* ]]
command -v restic >/dev/null

notify_failure() {
  local code="$1"
  test -n "${MONITORING_INGEST_URL:-}" || return 0
  test -s "$monitoring_token_file" || return 0
  local event_id="backup-$(date -u +%Y%m%dT%H%M%SZ)-$$"
  curl --fail --silent --show-error --max-time 5 --request POST \
    --header 'Content-Type: application/json' \
    --header "Authorization: Bearer $(cat "$monitoring_token_file")" \
    --data "{\"eventId\":\"$event_id\",\"occurredAt\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\",\"environment\":\"staging\",\"service\":\"offsite-backup\",\"severity\":\"critical\",\"code\":\"$code\"}" \
    "$MONITORING_INGEST_URL" >/dev/null || true
}
trap 'notify_failure OFFSITE_BACKUP_FAILED' ERR

backup_root=/opt/aven-staging/state/backups
latest="$(find "$backup_root" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' | sort -nr | head -1 | cut -d' ' -f2-)"
test -n "$latest"
test -s "$latest/manifest.json"

# The application creates and verifies the SQLite snapshots before this job runs.
restic backup --tag aven-staging -- "$latest"
restic forget --tag aven-staging \
  --keep-daily "${RESTIC_KEEP_DAILY:-14}" \
  --keep-weekly "${RESTIC_KEEP_WEEKLY:-8}" \
  --keep-monthly "${RESTIC_KEEP_MONTHLY:-12}" --prune
restic check --read-data-subset="${RESTIC_READ_DATA_SUBSET:-5%}"
install -d -m 0700 /var/lib/aven-staging
printf '%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > /var/lib/aven-staging/offsite-backup.last-success
trap - ERR
