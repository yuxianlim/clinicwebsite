#!/usr/bin/env bash
set -Eeuo pipefail

test "$(id -u)" = 0
set -a
# shellcheck disable=SC1091
source /etc/aven-staging/generated-credentials
set +a

request_status() { curl --silent --show-error --output /dev/null --write-out '%{http_code}' "$@"; }
origin=http://192.168.60.141
host_header='Host: aven.sean.tcmusa.ai'

printf 'unauthenticated_root=%s\n' "$(request_status --header "$host_header" "$origin/")"
printf 'authenticated_health=%s\n' "$(request_status --user "$STAGING_BASIC_AUTH_USER:$STAGING_BASIC_AUTH_PASSWORD" --header "$host_header" "$origin/api/health")"
printf 'invalid_webhook=%s\n' "$(request_status --request POST --header "$host_header" --header 'Content-Type: application/json' --data '{}' "$origin/api/stripe/webhook")"
printf 'unknown_host=%s\n' "$(request_status --header 'Host: invalid.example' "$origin/")"
