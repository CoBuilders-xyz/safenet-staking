#!/usr/bin/env bash
# Starts the status page image on config.yaml with synthetic secrets, and fails unless Gatus
# loads the configuration and the alert providers, and its disk check reads a number. Needs
# Docker and no secret: the values below are made up, and the checks they feed fail, which is
# not what this tests.
#
# Three runs: every variable set, then without SLACK_WEBHOOK_URL and ALERT_WEBHOOK_KEY, as on
# staging. Gatus must start in both, and keep the custom provider in the second. The third has
# no volume at /data, so df reads nothing: the disk check must fail there, not pass on a missing
# number.
#
#   bash ops/status/check-config.sh
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
image="safenet-status-check:local"
name="safenet-status-check-$$"
port="${STATUS_CHECK_PORT:-18080}"
data=""

cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  if [ -n "$data" ]; then rm -rf "$data"; fi
}
trap cleanup EXIT

fail() {
  echo "::error title=Status page configuration::$1"
  exit 1
}

# run <label> <providers that must load> <read|unreadable> [--env NAME=value ...]
run() {
  local label="$1" providers="$2" disk="$3" mount
  shift 3
  cleanup
  data=""
  if [ "$disk" = read ]; then
    data="$(mktemp -d)"
    chmod 777 "$data"
    mount=(--volume "$data:/data")
  else
    # No /data in the container. Gatus keeps its file beside the configuration for this run.
    mount=(--env GATUS_SQLITE_PATH=/config/gatus.db)
  fi
  docker run --detach --name "$name" --publish "127.0.0.1:${port}:8080" "${mount[@]}" \
    "$@" "$image" >/dev/null

  local healthy="" logs configured provider
  for _ in $(seq 1 60); do
    if [ "$(docker inspect --format '{{.State.Running}}' "$name")" != "true" ]; then break; fi
    if curl -fsS "http://127.0.0.1:${port}/health" >/dev/null 2>&1; then healthy=1; break; fi
    sleep 1
  done
  logs="$(docker logs "$name" 2>&1)"

  if [ -z "$healthy" ]; then
    echo "$logs" | tail -n 40
    fail "Gatus did not start on ops/status/config.yaml ${label}."
  fi
  # "ignoredProviders" also lists every provider this file does not configure.
  configured="$(echo "$logs" | grep -o 'configuredProviders=\[[^]]*\]' | head -n 1)"
  echo "Gatus started ${label}. ${configured}"
  for provider in $providers; do
    if ! echo "$configured" | grep -Eq "[[ ]${provider}[] ]"; then
      fail "Gatus did not load the ${provider} alert provider ${label}."
    fi
  done
  # The disk check: start.sh serves disk-usage.sh inside the container, and Gatus reads it. Gatus
  # reads a missing number as 0, which passes "< 80", so the proof is the has() condition: true
  # when df gave a percentage, false when it gave none. The share itself is this machine's disk,
  # so the limit is not tested. Gatus runs three checks at a time, and the ones before this one
  # can each take up to a minute, so the wait is long.
  local want answer=""
  if [ "$disk" = read ]; then
    want='"condition":"has([BODY].used_percent) == true","success":true'
  else
    want='"condition":"has([BODY].used_percent) (false) == true","success":false'
  fi
  for _ in $(seq 1 180); do
    answer="$(curl -fsS "http://127.0.0.1:${port}/api/v1/endpoints/monitoring_status-page-disk/statuses" 2>/dev/null || true)"
    if echo "$answer" | grep -Fq "$want"; then
      echo "The disk check answered as it must for a disk that is ${disk} ${label}."
      return
    fi
    sleep 1
  done
  echo "$answer" | head -c 600
  fail "The disk check did not answer as it must for a disk that is ${disk} ${label}."
}

docker build --quiet --tag "$image" "$here" >/dev/null

run "with every variable" "slack custom" read \
  --env SLACK_WEBHOOK_URL=https://hooks.slack.invalid/services/T0/B0/synthetic \
  --env ALERT_WEBHOOK_URL=https://alerts.invalid/hooks/status \
  --env ALERT_WEBHOOK_KEY=synthetic-key \
  --env GRAPH_API_KEY=synthetic-key

run "without Slack and the webhook key" "custom" read \
  --env ALERT_WEBHOOK_URL=https://alerts.invalid/hooks/status \
  --env GRAPH_API_KEY=synthetic-key

run "with no volume at /data" "custom" unreadable \
  --env ALERT_WEBHOOK_URL=https://alerts.invalid/hooks/status \
  --env GRAPH_API_KEY=synthetic-key

echo "ops/status/config.yaml: valid."
