#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL must point to the isolated Stage 4 test database}"
: "${RUNTIME_DATABASE_URL:?RUNTIME_DATABASE_URL must authenticate as the Stage 4 runtime LOGIN}"

postgres_url_host() {
  node --input-type=module -e '
    const url = new URL(process.argv[1]);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname) {
      throw new Error("Expected a PostgreSQL URL with a hostname");
    }
    process.stdout.write(url.hostname.toLowerCase());
  ' "$1"
}

assert_loopback_destination() {
  local connection_url="$1"
  local label="$2"
  local connection_host
  connection_host="$(postgres_url_host "$connection_url")"

  case "$connection_host" in
    localhost|127.0.0.1|::1|'[::1]')
      ;;
    *)
      printf 'Refusing Stage 4 integration: %s must target a loopback host.\n' "$label" >&2
      exit 1
      ;;
  esac
}

assert_stage4_identity() {
  local connection_url="$1"
  local expected_identity="$2"
  local label="$3"
  local actual_identity

  actual_identity="$(psql "$connection_url" -X -v ON_ERROR_STOP=1 -qAt \
    -c "SELECT current_database() || '|' || session_user")"

  if [[ "$actual_identity" != "$expected_identity" ]]; then
    printf 'Refusing Stage 4 integration: %s must use the isolated test database and expected LOGIN.\n' "$label" >&2
    exit 1
  fi
}

assert_listener_scope() {
  local connection_url="$1"
  local listener_addresses
  local address

  listener_addresses="$(psql "$connection_url" -X -v ON_ERROR_STOP=1 -qAt -c "SHOW listen_addresses")"

  if [[ "${GITHUB_ACTIONS:-}" == "true" && "${GITHUB_JOB:-}" == "stage4-postgres-integration" ]]; then
    # GitHub's PostgreSQL service is an ephemeral, job-scoped container.
    # Its wildcard listener is accepted only inside this isolated CI job.
    if [[ "$listener_addresses" != "*" ]]; then
      printf 'Refusing Stage 4 integration: unexpected PostgreSQL listener scope in GitHub Actions.\n' >&2
      exit 1
    fi
    return
  fi

  IFS=',' read -r -a listener_list <<< "$listener_addresses"
  for address in "${listener_list[@]}"; do
    address="${address//[[:space:]]/}"
    case "$address" in
      localhost|127.0.0.1|::1)
        ;;
      *)
        printf 'Refusing Stage 4 integration: local PostgreSQL listen_addresses must contain loopback addresses only.\n' >&2
        exit 1
        ;;
    esac
  done
}

assert_loopback_destination "$DATABASE_URL" "DATABASE_URL"
assert_loopback_destination "$RUNTIME_DATABASE_URL" "RUNTIME_DATABASE_URL"
assert_stage4_identity "$DATABASE_URL" "infinyx_stage4_test|infinyx_stage4_migrator" "DATABASE_URL"
assert_stage4_identity "$RUNTIME_DATABASE_URL" "infinyx_stage4_test|infinyx_stage4_runtime" "RUNTIME_DATABASE_URL"
assert_listener_scope "$DATABASE_URL"
assert_listener_scope "$RUNTIME_DATABASE_URL"

psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f migrations/0001_stage4_memory_audit.sql
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f test/integration/stage4-postgres-schema.integration.sql
psql "$RUNTIME_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f test/integration/stage4-runtime-login.integration.sql

node test/integration/stage4-postgres-adapter.integration.mjs
