#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL must point to the isolated Stage 4 CI PostgreSQL service}"
: "${RUNTIME_DATABASE_URL:?RUNTIME_DATABASE_URL must authenticate as the Stage 4 runtime LOGIN}"

# Refuse to run migrations or fixture writes unless both URLs resolve to the
# dedicated test database through a loopback connection and the expected LOGIN.
assert_stage4_connection() {
  local connection_url="$1"
  local expected_identity="$2"
  local label="$3"
  local actual_identity

  actual_identity="$(psql "$connection_url" -X -v ON_ERROR_STOP=1 -qAt \
    -c "SELECT current_database() || '|' || session_user || '|' || COALESCE(inet_server_addr()::text, '')")"

  if [[ "$actual_identity" != "$expected_identity" ]]; then
    printf 'Refusing Stage 4 integration: %s must use the isolated test database, expected login, and loopback server.\n' "$label" >&2
    exit 1
  fi
}

assert_stage4_connection "$DATABASE_URL" "infinyx_stage4_test|infinyx_stage4_migrator|127.0.0.1" "DATABASE_URL"
assert_stage4_connection "$RUNTIME_DATABASE_URL" "infinyx_stage4_test|infinyx_stage4_runtime|127.0.0.1" "RUNTIME_DATABASE_URL"

psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f migrations/0001_stage4_memory_audit.sql
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f test/integration/stage4-postgres-schema.integration.sql
psql "$RUNTIME_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f test/integration/stage4-runtime-login.integration.sql

node test/integration/stage4-postgres-adapter.integration.mjs
