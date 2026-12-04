#!/usr/bin/env bash
set -euo pipefail

: "${GITHUB_WORKSPACE:?GITHUB_WORKSPACE must be set}"
: "${RUNNER_TEMP:?RUNNER_TEMP must be set}"

evidence_dir="$GITHUB_WORKSPACE/.stage1-tls-evidence"
temp_root="$(mktemp -d "$RUNNER_TEMP/infinyx-pg-tls.XXXXXX")"
mount_dir="$temp_root/mount"
container_name="infinyx-stage1-postgres-tls"
result_file="$evidence_dir/results.txt"
mkdir -p "$evidence_dir" "$mount_dir"
rm -f "$result_file"

cleanup() {
  docker rm --force "$container_name" >/dev/null 2>&1 || true
  rm -rf "$temp_root"
}
trap cleanup EXIT

fail() {
  echo "Stage 1 TLS fixture failed: $*" >&2
  exit 1
}

{
  echo "Stage 1 — PostgreSQL 16 strict TLS fixture"
  echo "Node.js: $(node --version)"
  echo "npm: $(npm --version)"
  echo "OpenSSL: $(openssl version)"
  echo "PostgreSQL client: $(psql --version)"
  echo "Docker: $(docker --version)"
  echo "Fixture: postgres:16, isolated loopback port 55432"
  echo "Certificate private keys are created under RUNNER_TEMP and excluded from artifacts."
} | tee "$evidence_dir/runtime.txt" | tee -a "$GITHUB_STEP_SUMMARY"

# Create a short-lived test CA and a server certificate with DNS and IP SANs.
openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 2 \
  -keyout "$temp_root/test-ca.key" \
  -out "$mount_dir/ca.crt" \
  -subj "/CN=INFINYX Stage 1 Test CA" \
  -addext "basicConstraints=critical,CA:TRUE" \
  -addext "keyUsage=critical,keyCertSign,cRLSign"

openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 2 \
  -keyout "$temp_root/untrusted-ca.key" \
  -out "$temp_root/untrusted-ca.crt" \
  -subj "/CN=INFINYX Stage 1 Untrusted CA" \
  -addext "basicConstraints=critical,CA:TRUE" \
  -addext "keyUsage=critical,keyCertSign,cRLSign"

openssl req -new -newkey rsa:2048 -nodes -sha256 \
  -keyout "$mount_dir/server.key" \
  -out "$temp_root/server.csr" \
  -subj "/CN=localhost"

cat > "$temp_root/server.ext" <<'EOF'
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=DNS:localhost,DNS:infinyx-postgres-tls,IP:127.0.0.1
EOF

openssl x509 -req -sha256 -days 2 \
  -in "$temp_root/server.csr" \
  -CA "$mount_dir/ca.crt" \
  -CAkey "$temp_root/test-ca.key" \
  -CAcreateserial \
  -out "$mount_dir/server.crt" \
  -extfile "$temp_root/server.ext"

cat > "$mount_dir/pg_hba.conf" <<'EOF'
local all all trust
hostssl all all 0.0.0.0/0 scram-sha-256
hostssl all all ::/0 scram-sha-256
hostnossl all all 0.0.0.0/0 reject
hostnossl all all ::/0 reject
EOF

# The official image runs PostgreSQL as its own user; the private key must be
# readable by that user and must not be group/world accessible.
postgres_uid="$(docker run --rm --entrypoint id postgres:16 -u postgres)"
postgres_gid="$(docker run --rm --entrypoint id postgres:16 -g postgres)"
chmod 755 "$mount_dir"
chmod 644 "$mount_dir/ca.crt" "$mount_dir/server.crt" "$mount_dir/pg_hba.conf"
chmod 600 "$mount_dir/server.key"
sudo chown "$postgres_uid:$postgres_gid" "$mount_dir/server.key"

docker run --detach \
  --name "$container_name" \
  --publish 127.0.0.1:55432:5432 \
  --mount "type=bind,source=$mount_dir,target=/tls,readonly" \
  --env POSTGRES_DB=infinyx_tls_test \
  --env POSTGRES_USER=infinyx_tls_test \
  --env POSTGRES_PASSWORD=stage1-test-only \
  postgres:16 \
  -c ssl=on \
  -c ssl_min_protocol_version=TLSv1.2 \
  -c ssl_cert_file=/tls/server.crt \
  -c ssl_key_file=/tls/server.key \
  -c hba_file=/tls/pg_hba.conf >/dev/null

export PGPASSWORD="stage1-test-only"
ready=0
for attempt in $(seq 1 60); do
  if pg_isready -h 127.0.0.1 -p 55432 -U infinyx_tls_test -d infinyx_tls_test >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 1
done
if [[ "$ready" != "1" ]]; then
  docker logs "$container_name" >&2 || true
  fail "PostgreSQL TLS container did not become ready"
fi

connection_string() {
  local host="$1"
  local ca_file="$2"
  local sslmode="$3"
  printf 'host=%s hostaddr=127.0.0.1 port=55432 dbname=infinyx_tls_test user=infinyx_tls_test sslmode=%s connect_timeout=5' "$host" "$sslmode"
  if [[ -n "$ca_file" ]]; then
    printf ' sslrootcert=%s' "$ca_file"
  fi
}

record_pass() {
  echo "PASS: $1" | tee -a "$result_file" | tee -a "$GITHUB_STEP_SUMMARY"
}

assert_tls_connection() {
  local label="$1"
  local host="$2"
  local ca_file="$3"
  local output
  output="$(psql "$(connection_string "$host" "$ca_file" verify-full)" \
    --no-psqlrc --quiet --tuples-only --no-align --set ON_ERROR_STOP=1 \
    --command "SELECT ssl::text || '|' || version || '|' || cipher FROM pg_stat_ssl WHERE pid = pg_backend_pid();")" \
    || fail "$label: trusted TLS connection failed"
  [[ "$output" == true\|* ]] || fail "$label: server did not report an encrypted TLS session"
  record_pass "$label (server reports TLS: ${output%%|*})"
}

assert_rejected() {
  local label="$1"
  local conninfo="$2"
  local diagnostic="$temp_root/expected-rejection.txt"
  if psql "$conninfo" --no-psqlrc --quiet --tuples-only --set ON_ERROR_STOP=1 \
      --command "SELECT 1;" >"$diagnostic" 2>&1; then
    fail "$label: connection unexpectedly succeeded"
  fi
  record_pass "$label (connection rejected as expected)"
}

# Trusted CA + matching DNS SAN must connect and report TLS.
assert_tls_connection "trusted CA and matching DNS SAN" "localhost" "$mount_dir/ca.crt"

# The same endpoint must reject an unrelated trust root and a wrong DNS name.
assert_rejected "untrusted CA rejected" \
  "$(connection_string "localhost" "$temp_root/untrusted-ca.crt" verify-full)"
assert_rejected "trusted certificate with wrong DNS hostname rejected" \
  "$(connection_string "wrong.local" "$mount_dir/ca.crt" verify-full)"

# Exercise IP SAN matching and mismatch while pinning the TCP destination.
assert_tls_connection "trusted CA and matching IP SAN" "127.0.0.1" "$mount_dir/ca.crt"
assert_rejected "trusted certificate with wrong IP SAN rejected" \
  "$(connection_string "127.0.0.2" "$mount_dir/ca.crt" verify-full)"

# The HBA policy rejects non-TLS TCP sessions; no plaintext fallback is accepted.
assert_rejected "plaintext connection rejected by hostnossl policy" \
  "$(connection_string "localhost" "" disable)"

unset PGPASSWORD

# Stage 11 uses the repository's real identity schema through the same strict-TLS fixture.
PGPASSWORD=stage1-test-only psql "host=127.0.0.1 port=55432 dbname=infinyx_tls_test user=infinyx_tls_test sslmode=verify-full sslrootcert=$mount_dir/ca.crt connect_timeout=5" \
  --no-psqlrc --quiet --set ON_ERROR_STOP=1 --file "$GITHUB_WORKSPACE/migrations/0001_identity_authorization.sql"
record_pass "repository identity schema migration applied over strict CA-verified TLS"

echo "RESULT: all Stage 1 strict TLS fixture checks passed" | tee -a "$result_file" | tee -a "$GITHUB_STEP_SUMMARY"

# Stage 2 runs while the TLS fixture and its public CA certificate still exist.
export INFINYX_STAGE2_TLS_CA="$mount_dir/ca.crt"
node test/postgres/cancellation-candidates.integration.mjs

# Stage 4 runs against the same disposable PostgreSQL 16 strict-TLS fixture.
node test/postgres/cancellation-stage4.integration.mjs

# Stage 5 has a known candidate-gate failure; retain its exit status but still
# execute Stage 6 so the alternative candidate receives an independent test.
stage5_status=0
node test/postgres/pipeline-cancellation-race.integration.mjs || stage5_status=$?

# Stage 6 executes the authorized PostgreJS 3.17.1 completion-boundary comparison.
stage6_status=0
node test/postgres/postgrejs-pipeline-cancellation-race.integration.mjs || stage6_status=$?

# Stage 7 tests the official Postgres.js reserve().signal() acquisition-wait API.
stage7_status=0
node test/postgres/postgresjs-reserve-signal.integration.mjs || stage7_status=$?

# Stage 8 verifies active-query isolation across two independent reserved leases.
stage8_status=0
node test/postgres/postgresjs-reserved-lease-isolation.integration.mjs || stage8_status=$?

# Stage 9 stress-tests reserved-lease isolation, saturated queue abort, and release/abort races.
stage9_status=0
node test/postgres/postgresjs-reserved-lease-stress.integration.mjs || stage9_status=$?

# Stage 10 exercises the complete test-only request lifecycle on reserved leases.
stage10_status=0
node test/postgres/postgresjs-request-lifecycle.integration.mjs || stage10_status=$?

# Stage 11 exercises the actual INFINYX HostPrincipalDirectory and HTTP disconnect path.
stage11_status=0
node test/postgres/postgresjs-host-directory-adapter.integration.mjs || stage11_status=$?

# Stage 12 and 13 run in one isolated harness: private ownership/FIFO plus active cancellation.
stage12_status=0
node test/postgres/postgresjs-private-adapter-scheduler.integration.mjs || stage12_status=$?
stage13_status=$stage12_status

if [[ "$stage5_status" -ne 0 || "$stage6_status" -ne 0 || "$stage7_status" -ne 0 || "$stage8_status" -ne 0 || "$stage9_status" -ne 0 || "$stage10_status" -ne 0 || "$stage11_status" -ne 0 || "$stage12_status" -ne 0 || "$stage13_status" -ne 0 ]]; then
  echo "Stage 5 exit=$stage5_status; Stage 6 exit=$stage6_status; Stage 7 exit=$stage7_status; Stage 8 exit=$stage8_status; Stage 9 exit=$stage9_status; Stage 10 exit=$stage10_status; Stage 11 exit=$stage11_status; Stage 12/13 harness exit=$stage12_status" >&2
fi

if [[ "$stage5_status" -ne 0 || "$stage6_status" -ne 0 || "$stage7_status" -ne 0 || "$stage8_status" -ne 0 || "$stage9_status" -ne 0 || "$stage10_status" -ne 0 || "$stage11_status" -ne 0 || "$stage12_status" -ne 0 || "$stage13_status" -ne 0 ]]; then
  echo "Stage 5 exit=$stage5_status; Stage 6 exit=$stage6_status; Stage 7 exit=$stage7_status; Stage 8 exit=$stage8_status; Stage 9 exit=$stage9_status; Stage 10 exit=$stage10_status; Stage 11 exit=$stage11_status; Stage 12 exit=$stage12_status; Stage 13 exit=$stage13_status" >&2
  exit 1
fi
