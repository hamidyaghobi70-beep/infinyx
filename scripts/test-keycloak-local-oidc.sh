#!/usr/bin/env bash
set -Eeuo pipefail

IMAGE="quay.io/keycloak/keycloak@sha256:3879c623248408de29a5303178b5816c77e8dfef3890c361f8c0bbeaa979ba3b"
CONTAINER="infinyx-keycloak-oidc-test"
PORT="${INFINYX_KEYCLOAK_TEST_PORT:-18443}"
REALM="infinyx-test"
CLIENT_ID="infinyx-web"
ISSUER="https://localhost:${PORT}/realms/${REALM}"
REDIRECT_URI="https://app.example.test/auth/callback"
PUBLIC_ORIGIN="https://app.example.test"

for command in docker openssl curl node grep seq; do
  command -v "$command" >/dev/null 2>&1 || {
    echo "Missing required command: $command" >&2
    exit 2
  }
done

docker info >/dev/null 2>&1 || {
  echo "Docker daemon is unavailable; the local Keycloak test requires a running Docker engine." >&2
  exit 2
}

if ! [[ "$PORT" =~ ^[0-9]{1,5}$ ]] || (( PORT < 1024 || PORT > 65535 )); then
  echo "INFINYX_KEYCLOAK_TEST_PORT must be an integer from 1024 through 65535." >&2
  exit 2
fi

tmp_dir="$(mktemp -d)"
admin_password="$(openssl rand -hex 24)"
client_secret="$(openssl rand -hex 32)"
test_password="$(openssl rand -hex 24)"
runtime_pid=""
runtime_role=""

cleanup() {
  if [[ -n "$runtime_pid" ]]; then
    kill -TERM "$runtime_pid" >/dev/null 2>&1 || true
    wait "$runtime_pid" >/dev/null 2>&1 || true
  fi
  if [[ -n "$runtime_role" && -n "${DATABASE_URL:-}" ]]; then
    RUNTIME_TEST_ROLE="$runtime_role" node --input-type=module <<'NODE'
import { Pool } from "pg";
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
try {
  const role = process.env.RUNTIME_TEST_ROLE;
  if (!/^[a-z0-9_]+$/.test(role ?? "")) throw new Error("Invalid disposable runtime role name");

  const databaseRevoke = await pool.query(
    "SELECT format('REVOKE ALL PRIVILEGES ON DATABASE %I FROM %I', current_database(), $1::text) AS statement",
    [role]
  );
  await pool.query(databaseRevoke.rows[0].statement);

  const schemaRevoke = await pool.query(
    "SELECT format('REVOKE ALL PRIVILEGES ON SCHEMA public FROM %I', $1::text) AS statement",
    [role]
  );
  await pool.query(schemaRevoke.rows[0].statement);

  const tableRevoke = await pool.query(
    "SELECT format('REVOKE ALL PRIVILEGES ON TABLE public.api_rate_limit_counters FROM %I', $1::text) AS statement",
    [role]
  );
  await pool.query(tableRevoke.rows[0].statement);

  const dropRole = await pool.query(
    "SELECT format('DROP ROLE IF EXISTS %I', $1::text) AS statement",
    [role]
  );
  await pool.query(dropRole.rows[0].statement);
} finally {
  await pool.end();
}
NODE
  fi
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  rm -rf "$tmp_dir"
}
trap cleanup EXIT INT TERM

openssl req -x509 -newkey rsa:2048 -nodes \
  -keyout "$tmp_dir/localhost.key" \
  -out "$tmp_dir/localhost.crt" \
  -days 1 -subj "/CN=localhost" \
  -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" >/dev/null 2>&1
chmod 644 "$tmp_dir/localhost.key" "$tmp_dir/localhost.crt"

docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
docker run --detach --name "$CONTAINER" \
  --publish "127.0.0.1:${PORT}:8443" \
  --memory 2g \
  --volume "$tmp_dir/localhost.crt:/opt/keycloak/conf/server.crt.pem:ro" \
  --volume "$tmp_dir/localhost.key:/opt/keycloak/conf/server.key.pem:ro" \
  --env KC_BOOTSTRAP_ADMIN_USERNAME=infinyx-test-admin \
  --env "KC_BOOTSTRAP_ADMIN_PASSWORD=$admin_password" \
  "$IMAGE" start-dev \
  --https-port=8443 \
  --https-certificate-file=/opt/keycloak/conf/server.crt.pem \
  --https-certificate-key-file=/opt/keycloak/conf/server.key.pem \
  --hostname="https://localhost:${PORT}" \
  --hostname-strict=false >/dev/null

export NODE_EXTRA_CA_CERTS="$tmp_dir/localhost.crt"
export INFINYX_KEYCLOAK_ISSUER="$ISSUER"
export INFINYX_KEYCLOAK_CLIENT_ID="$CLIENT_ID"
export INFINYX_KEYCLOAK_CLIENT_SECRET="$client_secret"
export INFINYX_KEYCLOAK_REDIRECT_URI="$REDIRECT_URI"
export INFINYX_KEYCLOAK_PUBLIC_ORIGIN="$PUBLIC_ORIGIN"
export INFINYX_KEYCLOAK_USERNAME="infinyx-synthetic-user"
export INFINYX_KEYCLOAK_PASSWORD="$test_password"

ready=0
for attempt in $(seq 1 90); do
  if curl --fail --silent --show-error --cacert "$tmp_dir/localhost.crt" \
    "https://localhost:${PORT}/realms/master/.well-known/openid-configuration" >/dev/null 2>&1; then
    ready=1
    break
  fi
  if ! docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null | grep -q true; then
    docker logs "$CONTAINER" >&2 || true
    echo "Keycloak exited before becoming ready." >&2
    exit 1
  fi
  sleep 2
done
if [[ "$ready" != "1" ]]; then
  docker logs "$CONTAINER" >&2 || true
  echo "Keycloak did not become ready within 180 seconds." >&2
  exit 1
fi

admin_token="$(
  curl --fail --silent --show-error --cacert "$tmp_dir/localhost.crt" \
    --request POST "https://localhost:${PORT}/realms/master/protocol/openid-connect/token" \
    --header "content-type: application/x-www-form-urlencoded" \
    --data-urlencode "grant_type=password" \
    --data-urlencode "client_id=admin-cli" \
    --data-urlencode "username=infinyx-test-admin" \
    --data-urlencode "password=$admin_password" |
  node --input-type=commonjs -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const v=JSON.parse(s);if(!v.access_token)process.exit(1);process.stdout.write(v.access_token)})'
)"

auth_header="Authorization: Bearer $admin_token"
curl --fail --silent --show-error --cacert "$tmp_dir/localhost.crt" \
  --request POST "https://localhost:${PORT}/admin/realms" \
  --header "$auth_header" --header "content-type: application/json" \
  --data '{"realm":"infinyx-test","enabled":true,"sslRequired":"external"}' >/dev/null

CLIENT_SECRET="$client_secret" CLIENT_ID="$CLIENT_ID" REDIRECT_URI="$REDIRECT_URI" PUBLIC_ORIGIN="$PUBLIC_ORIGIN" \
node --input-type=module <<'NODE' > "$tmp_dir/client.json"
const client = {
  clientId: process.env.CLIENT_ID,
  name: "INFINYX disposable OIDC integration test",
  enabled: true,
  protocol: "openid-connect",
  publicClient: false,
  bearerOnly: false,
  standardFlowEnabled: true,
  implicitFlowEnabled: false,
  directAccessGrantsEnabled: false,
  serviceAccountsEnabled: false,
  clientAuthenticatorType: "client-secret",
  secret: process.env.CLIENT_SECRET,
  redirectUris: [process.env.REDIRECT_URI],
  webOrigins: [process.env.PUBLIC_ORIGIN],
  attributes: { "pkce.code.challenge.method": "S256" }
};
process.stdout.write(JSON.stringify(client));
NODE

curl --fail --silent --show-error --cacert "$tmp_dir/localhost.crt" \
  --request POST "https://localhost:${PORT}/admin/realms/${REALM}/clients" \
  --header "$auth_header" --header "content-type: application/json" \
  --data-binary "@$tmp_dir/client.json" >/dev/null

client_uuid="$(
  curl --fail --silent --show-error --cacert "$tmp_dir/localhost.crt" \
    --header "$auth_header" \
    "https://localhost:${PORT}/admin/realms/${REALM}/clients?clientId=${CLIENT_ID}" |
  node --input-type=commonjs -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const v=JSON.parse(s);if(!Array.isArray(v)||v.length!==1||!v[0].id)process.exit(1);process.stdout.write(v[0].id)})'
)"
export INFINYX_KEYCLOAK_CLIENT_SECRET="$(
  curl --fail --silent --show-error --cacert "$tmp_dir/localhost.crt" \
    --header "$auth_header" \
    "https://localhost:${PORT}/admin/realms/${REALM}/clients/${client_uuid}/client-secret" |
  node --input-type=commonjs -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const v=JSON.parse(s);if(typeof v.value!=="string"||!v.value)process.exit(1);process.stdout.write(v.value)})'
)"

export INFINYX_KEYCLOAK_MFA_REQUIRED_ACR="urn:rinovyx:loa:2"
export INFINYX_KEYCLOAK_OTP_SECRET="$(node --input-type=module <<'NODE'
import { randomBytes } from "node:crypto";
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const bytes = randomBytes(20);
let bits = 0, value = 0, output = "";
for (const byte of bytes) {
  value = (value << 8) | byte;
  bits += 8;
  while (bits >= 5) {
    output += alphabet[(value >>> (bits - 5)) & 31];
    bits -= 5;
  }
}
if (bits > 0) output += alphabet[(value << (5 - bits)) & 31];
process.stdout.write(output);
NODE
)"
INFINYX_KEYCLOAK_ADMIN_TOKEN="$admin_token" \
INFINYX_KEYCLOAK_BASE_URL="https://localhost:${PORT}" \
INFINYX_KEYCLOAK_REALM="$REALM" \
INFINYX_KEYCLOAK_CLIENT_UUID="$client_uuid" \
INFINYX_KEYCLOAK_MFA_REQUIRED_ACR="$INFINYX_KEYCLOAK_MFA_REQUIRED_ACR" \
NODE_EXTRA_CA_CERTS="$tmp_dir/localhost.crt" \
node scripts/configure-keycloak-mfa-test.mjs

USER_PASSWORD="$test_password" INFINYX_KEYCLOAK_OTP_SECRET="$INFINYX_KEYCLOAK_OTP_SECRET" \
node --input-type=module <<'NODE' > "$tmp_dir/user.json"
const user = {
  username: "infinyx-synthetic-user",
  firstName: "INFINYX",
  lastName: "Synthetic Test",
  email: "infinyx-synthetic-user@example.test",
  enabled: true,
  emailVerified: true,
  totp: true,
  credentials: [
    { type: "password", value: process.env.USER_PASSWORD, temporary: false },
    {
      type: "otp",
      userLabel: "INFINYX disposable TOTP",
      secretData: JSON.stringify({ value: process.env.INFINYX_KEYCLOAK_OTP_SECRET }),
      credentialData: JSON.stringify({
        digits: 6,
        counter: 0,
        period: 30,
        algorithm: "HmacSHA1",
        subType: "totp"
      })
    }
  ]
};
process.stdout.write(JSON.stringify(user));
NODE

curl --fail --silent --show-error --cacert "$tmp_dir/localhost.crt" \
  --request POST "https://localhost:${PORT}/admin/realms/${REALM}/users" \
  --header "$auth_header" --header "content-type: application/json" \
  --data-binary "@$tmp_dir/user.json" >/dev/null


npx vitest run test/security/keycloak-oidc.integration.test.ts

# The CI job supplies a disposable PostgreSQL database. Exercise the actual
# server entry point with a separate least-privilege login, ephemeral OIDC
# credentials and independent random encryption/HMAC keys.
if [[ -n "${DATABASE_URL:-}" ]]; then
  npm run build

  runtime_credentials="$(
    node --input-type=module <<'NODE'
import { randomBytes } from "node:crypto";
import { Pool } from "pg";

const role = `rinovyx_runtime_test_${randomBytes(6).toString("hex")}`;
const password = randomBytes(32).toString("hex");
const admin = new Pool({ connectionString: process.env.DATABASE_URL });
try {
  await admin.query(
    `CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT`
  );
  const grants = [
    "GRANT CONNECT ON DATABASE %I TO %I",
    "GRANT USAGE ON SCHEMA public TO %I",
    "GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.api_rate_limit_counters TO %I"
  ];
  const databaseGrant = await admin.query(
    "SELECT format($1::text, current_database(), $2::text) AS statement",
    [grants[0], role]
  );
  await admin.query(databaseGrant.rows[0].statement);
  const schemaGrant = await admin.query(
    "SELECT format($1::text, $2::text) AS statement",
    [grants[1], role]
  );
  await admin.query(schemaGrant.rows[0].statement);
  const tableGrant = await admin.query(
    "SELECT format($1::text, $2::text) AS statement",
    [grants[2], role]
  );
  await admin.query(tableGrant.rows[0].statement);
  const appUrl = new URL(process.env.DATABASE_URL);
  appUrl.username = role;
  appUrl.password = password;
  process.stdout.write(JSON.stringify({ role, databaseUrl: appUrl.toString() }));
} finally {
  await admin.end();
}
NODE
  )"
  runtime_role="$(node --input-type=module -e 'let s="";for await(const c of process.stdin)s+=c;process.stdout.write(JSON.parse(s).role)' <<<"$runtime_credentials")"
  runtime_database_url="$(node --input-type=module -e 'let s="";for await(const c of process.stdin)s+=c;process.stdout.write(JSON.parse(s).databaseUrl)' <<<"$runtime_credentials")"

  runtime_port="${INFINYX_RUNTIME_TEST_PORT:-18444}"
  # These values exercise startup validation only; this disposable realm does not assert production MFA claim mapping.
  NODE_ENV=test \
  HOST=127.0.0.1 \
  PORT="$runtime_port" \
  AUDIT_DB_PATH="$tmp_dir/runtime-audit.sqlite" \
  RINOVYX_AUTHENTICATED_API_ENABLED=true \
  DATABASE_URL="$runtime_database_url" \
  DATABASE_SSL=disable \
  OIDC_ISSUER="$ISSUER" \
  OIDC_CLIENT_ID="$CLIENT_ID" \
  OIDC_CLIENT_SECRET="$INFINYX_KEYCLOAK_CLIENT_SECRET" \
  OIDC_REDIRECT_URI="$REDIRECT_URI" \
  PUBLIC_ORIGIN="$PUBLIC_ORIGIN" \
  API_AUDIENCE="https://rinovyx-api.private" \
  OIDC_MFA_REQUIRED_ACR="urn:rinovyx:test:loa:2" \
  OIDC_MFA_REQUIRED_AMR="otp" \
  OIDC_MFA_MAX_AGE_SECONDS=300 \
  SESSION_ENCRYPTION_KEY_BASE64="$(openssl rand -base64 32)" \
  TRANSACTION_ENCRYPTION_KEY_BASE64="$(openssl rand -base64 32)" \
  RATE_LIMIT_HASH_KEY_BASE64="$(openssl rand -base64 32)" \
  NODE_EXTRA_CA_CERTS="$tmp_dir/localhost.crt" \
  node dist/server.js >"$tmp_dir/authenticated-runtime.log" 2>&1 &
  runtime_pid=$!

  runtime_ready=0
  for attempt in $(seq 1 30); do
    if curl --fail --silent "http://127.0.0.1:$runtime_port/health" >/dev/null; then
      runtime_ready=1
      break
    fi
    if ! kill -0 "$runtime_pid" 2>/dev/null; then
      cat "$tmp_dir/authenticated-runtime.log" >&2
      echo "Authenticated RINOVYX runtime exited before becoming healthy." >&2
      exit 1
    fi
    sleep 1
  done
  if [[ "$runtime_ready" != "1" ]]; then
    cat "$tmp_dir/authenticated-runtime.log" >&2
    echo "Authenticated RINOVYX runtime did not become healthy within 30 seconds." >&2
    exit 1
  fi

  echo "Authenticated RINOVYX runtime reached /health; requesting graceful shutdown."
  kill -TERM "$runtime_pid"
  shutdown_complete=0
  for attempt in $(seq 1 20); do
    if ! kill -0 "$runtime_pid" 2>/dev/null; then
      shutdown_complete=1
      break
    fi
    sleep 1
  done
  if [[ "$shutdown_complete" != "1" ]]; then
    cat "$tmp_dir/authenticated-runtime.log" >&2
    echo "Authenticated RINOVYX runtime did not exit within 20 seconds after SIGTERM." >&2
    kill -KILL "$runtime_pid" >/dev/null 2>&1 || true
    wait "$runtime_pid" >/dev/null 2>&1 || true
    runtime_pid=""
    exit 1
  fi
  wait "$runtime_pid"
  runtime_pid=""
  echo "Authenticated RINOVYX runtime startup, health check and graceful shutdown passed."
fi