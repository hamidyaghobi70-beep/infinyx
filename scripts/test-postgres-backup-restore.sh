#!/usr/bin/env bash
set -euo pipefail

if [[ "${NODE_ENV:-}" != "test" ]]; then
  echo "Refusing backup/restore rehearsal unless NODE_ENV=test." >&2
  exit 2
fi

# This destructive rehearsal is CI-only and must target the local ephemeral service.
if [[ "${CI:-}" != "true" || "${PGHOST:-}" != "127.0.0.1" || "${PGPORT:-}" != "5432" || "${PGUSER:-}" != "postgres" || "${PGDATABASE:-}" != "postgres" ]]; then
  echo "Refusing backup/restore rehearsal outside the approved disposable CI PostgreSQL service." >&2
  exit 2
fi

# Prevent libpq service or host-address overrides from redirecting connections.
if [[ -n "${PGHOSTADDR:-}" || -n "${PGSERVICE:-}" || -n "${PGSERVICEFILE:-}" ]]; then
  echo "Refusing PostgreSQL connection overrides in disposable rehearsal." >&2
  exit 2
fi

# The workflow invokes this script with docker exec against the exact
# PostgreSQL service container created for this disposable CI job. This
# environment check is defense-in-depth; container identity is established
# by the workflow's docker exec target, not by a database marker.

source_db="${SOURCE_TEST_DATABASE_NAME:-infinyx_backup_source}"
restore_db="${RESTORE_TEST_DATABASE_NAME:-infinyx_backup_restore}"

for name in "$source_db" "$restore_db"; do
  if [[ ! "$name" =~ ^infinyx_backup_[a-z0-9_]+$ ]]; then
    echo "Refusing non-disposable database name." >&2
    exit 2
  fi
done

if [[ "$source_db" == "$restore_db" ]]; then
  echo "Source and restore databases must be different." >&2
  exit 2
fi

client_major="$(pg_dump --version | awk '{print $3}' | cut -d. -f1)"
server_version="$(psql --no-psqlrc --tuples-only --no-align --command='SHOW server_version_num')"
server_major="$((server_version / 10000))"
if [[ "$client_major" != "$server_major" ]]; then
  echo "Refusing mismatched PostgreSQL client/server majors: client $client_major, server $server_major." >&2
  exit 2
fi

# Never drop or overwrite a pre-existing database, even inside the
# expected CI service. Only create fresh rehearsal databases.
existing_databases="$(psql --no-psqlrc --tuples-only --no-align --set=ON_ERROR_STOP=1 \
  --dbname=postgres --command="SELECT datname FROM pg_database WHERE datname IN ('$source_db', '$restore_db') ORDER BY datname")"
if [[ -n "$existing_databases" ]]; then
  echo "Refusing to reuse pre-existing rehearsal database(s): $existing_databases" >&2
  exit 2
fi

backup_file="$(mktemp "${TMPDIR:-/tmp}/infinyx-backup-restore.XXXXXX.dump")"
created_source=false
created_restore=false
cleanup() {
  if [[ "$created_restore" == "true" ]]; then
    dropdb --if-exists --maintenance-db=postgres "$restore_db" >/dev/null 2>&1 || true
  fi
  if [[ "$created_source" == "true" ]]; then
    dropdb --if-exists --maintenance-db=postgres "$source_db" >/dev/null 2>&1 || true
  fi
  rm -f "$backup_file"
}
trap cleanup EXIT

# Both names were confirmed absent immediately before creation. The job's
# PostgreSQL service is disposable and is destroyed by the CI runner.
createdb --maintenance-db=postgres "$source_db"
created_source=true

psql --no-psqlrc --set=ON_ERROR_STOP=1 --dbname="$source_db" <<'SQL'
CREATE TABLE backup_rehearsal_fixture (
  id integer PRIMARY KEY,
  payload text NOT NULL
);
INSERT INTO backup_rehearsal_fixture (id, payload) VALUES
  (1, 'synthetic-alpha'),
  (2, 'synthetic-beta'),
  (3, 'synthetic-gamma');
SQL

started_at="$(date +%s)"
pg_dump --format=custom --no-owner --no-acl --file="$backup_file" "$source_db"
backup_sha256="$(sha256sum "$backup_file" | awk '{print $1}')"

createdb --maintenance-db=postgres "$restore_db"
created_restore=true
pg_restore --exit-on-error --no-owner --no-acl --dbname="$restore_db" "$backup_file"

restored_fixture="$(psql --no-psqlrc --no-align --tuples-only --set=ON_ERROR_STOP=1 --dbname="$restore_db" \
  --command="SELECT string_agg(id::text || ':' || payload, ',' ORDER BY id) FROM backup_rehearsal_fixture")"
expected_fixture="1:synthetic-alpha,2:synthetic-beta,3:synthetic-gamma"
if [[ "$restored_fixture" != "$expected_fixture" ]]; then
  echo "Restored fixture verification failed." >&2
  exit 1
fi

elapsed_seconds="$(( $(date +%s) - started_at ))"
printf 'PostgreSQL disposable backup/restore rehearsal passed.\n'
printf 'PostgreSQL client: %s\n' "$(pg_dump --version)"
printf 'Source database: %s\n' "$source_db"
printf 'Restore database: %s\n' "$restore_db"
printf 'Restored fixture rows: 3\n'
printf 'Backup SHA-256: %s\n' "$backup_sha256"
printf 'Backup + restore elapsed seconds: %s\n' "$elapsed_seconds"
