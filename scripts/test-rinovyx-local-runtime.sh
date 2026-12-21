#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
RUNTIME_DIR="$ROOT/.local-runtime"
CERT_DIR="$RUNTIME_DIR/certs"
REALM_DIR="$RUNTIME_DIR/realm"
ENV_FILE="$RUNTIME_DIR/.env"
COMPOSE_FILE="$ROOT/compose.rinovyx-local.yml"
PROJECT="rinovyx-local-runtime-ci"
APP_ORIGIN="https://app.localhost:18444"
ISSUER="https://keycloak.localhost:18443/realms/rinovyx-local"

if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  echo "Docker Engine and Docker Compose v2 are required for this smoke test." >&2
  exit 2
fi
for command in openssl curl node; do
  command -v "$command" >/dev/null 2>&1 || { echo "Missing required command: $command" >&2; exit 2; }
done

rm -rf "$RUNTIME_DIR"
mkdir -p "$CERT_DIR" "$REALM_DIR"

postgres_admin_password="$(openssl rand -hex 32)"
app_db_password="$(openssl rand -hex 32)"
keycloak_admin_password="$(openssl rand -hex 32)"
owner_password="$(openssl rand -hex 32)"
client_secret="$(openssl rand -hex 32)"
tls_password="$(openssl rand -hex 24)"
session_key="$(openssl rand -base64 32 | tr -d '\n')"
transaction_key="$(openssl rand -base64 32 | tr -d '\n')"
rate_key="$(openssl rand -base64 32 | tr -d '\n')"
buyer_key="$(openssl rand -base64 32 | tr -d '\n')"
seller_bank_key="$(openssl rand -base64 32 | tr -d '\n')"
user_id="$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')"
tenant_id="$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')"
owner_username="rinovyx-owner"
admin_username="rinovyx-local-admin"

openssl req -x509 -newkey rsa:2048 -nodes -days 2 \
  -keyout "$CERT_DIR/localhost.key" \
  -out "$CERT_DIR/localhost.pem" \
  -subj "/CN=localhost" \
  -addext "subjectAltName=DNS:app.localhost,DNS:keycloak.localhost" >/dev/null 2>&1
openssl pkcs12 -export \
  -out "$CERT_DIR/localhost.pfx" \
  -inkey "$CERT_DIR/localhost.key" \
  -in "$CERT_DIR/localhost.pem" \
  -passout "pass:$tls_password" >/dev/null 2>&1
chmod 644 "$CERT_DIR/localhost.pfx" "$CERT_DIR/localhost.pem"

cat > "$ENV_FILE" <<EOF
POSTGRES_ADMIN_PASSWORD=$postgres_admin_password
RINOVYX_APP_DB_PASSWORD=$app_db_password
KEYCLOAK_ADMIN_USERNAME=$admin_username
KEYCLOAK_ADMIN_PASSWORD=$keycloak_admin_password
KEYCLOAK_REALM=rinovyx-local
KEYCLOAK_CLIENT_ID=rinovyx-local-web
KEYCLOAK_CLIENT_SECRET=$client_secret
KEYCLOAK_OWNER_USERNAME=$owner_username
KEYCLOAK_OWNER_PASSWORD=$owner_password
RINOVYX_LOCAL_USER_ID=$user_id
RINOVYX_LOCAL_TENANT_ID=$tenant_id
RINOVYX_LOCAL_TENANT_NAME="RINOVYX Local Demo Store"
TLS_KEYSTORE_PASSWORD=$tls_password
SESSION_ENCRYPTION_KEY_BASE64=$session_key
TRANSACTION_ENCRYPTION_KEY_BASE64=$transaction_key
RATE_LIMIT_HASH_KEY_BASE64=$rate_key
RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY=$buyer_key
RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY=$seller_bank_key
EOF

export KEYCLOAK_CLIENT_SECRET="$client_secret"
export KEYCLOAK_OWNER_PASSWORD="$owner_password"
export KEYCLOAK_OWNER_USERNAME="$owner_username"
export RINOVYX_LOCAL_USER_ID="$user_id"
node --input-type=module <<'NODE'
import { writeFileSync } from "node:fs";
const realm = {
  realm: "rinovyx-local",
  enabled: true,
  sslRequired: "external",
  clients: [{
    clientId: "rinovyx-local-web",
    name: "RINOVYX isolated local web client",
    enabled: true,
    protocol: "openid-connect",
    publicClient: false,
    bearerOnly: false,
    standardFlowEnabled: true,
    implicitFlowEnabled: false,
    directAccessGrantsEnabled: false,
    serviceAccountsEnabled: false,
    clientAuthenticatorType: "client-secret",
    secret: process.env.KEYCLOAK_CLIENT_SECRET,
    redirectUris: ["https://app.localhost:18444/auth/callback"],
    webOrigins: ["https://app.localhost:18444"],
    attributes: { "pkce.code.challenge.method": "S256" }
  }],
  users: [{
    id: process.env.RINOVYX_LOCAL_USER_ID,
    username: process.env.KEYCLOAK_OWNER_USERNAME,
    firstName: "RINOVYX",
    lastName: "Local Owner",
    email: "owner@local.test",
    emailVerified: true,
    enabled: true,
    credentials: [{ type: "password", value: process.env.KEYCLOAK_OWNER_PASSWORD, temporary: false }]
  }]
};
writeFileSync(".local-runtime/realm/rinovyx-local-realm.json", JSON.stringify(realm));
NODE

compose() {
  docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" -p "$PROJECT" "$@"
}
cleanup() {
  local status=$?
  trap - EXIT
  if (( status != 0 )); then compose logs --tail=80 db keycloak migrate bootstrap app proxy >&2 || true; fi
  compose down --volumes --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$RUNTIME_DIR"
  exit "$status"
}
trap cleanup EXIT

compose config --quiet
compose up -d --build proxy

ready=0
for attempt in $(seq 1 180); do
  if curl --silent --fail \
    --resolve "app.localhost:18444:127.0.0.1" \
    --cacert "$CERT_DIR/localhost.pem" \
    "$APP_ORIGIN/health" >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 2
done
if [[ "$ready" != "1" ]]; then
  echo "Real RINOVYX application did not become healthy." >&2
  echo "--- Compose service state ---" >&2
  compose ps --all >&2 || true
  echo "--- HTTPS probe with certificate verification ---" >&2
  curl --verbose --max-time 10 --resolve "app.localhost:18444:127.0.0.1" \
    --cacert "$CERT_DIR/localhost.pem" "$APP_ORIGIN/health" >&2 || true
  echo "--- HTTPS probe without certificate verification (diagnostic only) ---" >&2
  curl --verbose --insecure --max-time 10 --resolve "app.localhost:18444:127.0.0.1" \
    "$APP_ORIGIN/health" >&2 || true
  echo "--- Proxy and application logs ---" >&2
  compose logs --no-color --tail=120 proxy app >&2 || true
  exit 1
fi

metadata="$(curl --silent --show-error --fail \
  --resolve "keycloak.localhost:18443:127.0.0.1" \
  --cacert "$CERT_DIR/localhost.pem" \
  "$ISSUER/.well-known/openid-configuration")"
ISSUER_EXPECTED="$ISSUER" OIDC_METADATA="$metadata" node --input-type=module <<'NODE'
const metadata = JSON.parse(process.env.OIDC_METADATA);
if (metadata.issuer !== process.env.ISSUER_EXPECTED ||
    !metadata.authorization_endpoint?.startsWith("https://keycloak.localhost:18443/") ||
    !metadata.token_endpoint?.startsWith("https://keycloak.localhost:18443/")) {
  throw new Error("Keycloak discovery does not match the configured HTTPS issuer.");
}
NODE

home_page="$(curl --silent --show-error --fail \
  --resolve "app.localhost:18444:127.0.0.1" \
  --cacert "$CERT_DIR/localhost.pem" \
  "$APP_ORIGIN/")"
if ! grep -Fq "بازارچه آنلاین" <<<"$home_page"; then
  echo "The real application home page did not contain the expected storefront marker." >&2
  exit 1
fi

for protected_path in /seller /seller/growth /rinovyx-seller-panel.css /rinovyx-seller-navigation.js /demo; do
  protected_status="$(curl --silent --output /dev/null --write-out '%{http_code}' \
    --resolve "app.localhost:18444:127.0.0.1" \
    --cacert "$CERT_DIR/localhost.pem" \
    "$APP_ORIGIN$protected_path")"
  if [[ "$protected_status" != "302" ]]; then
    echo "Unauthenticated seller route $protected_path did not redirect to OIDC login (HTTP $protected_status)." >&2
    exit 1
  fi
done

invite_status="$(curl --silent --output /dev/null --write-out '%{http_code}' \
  --resolve "app.localhost:18444:127.0.0.1" \
  --cacert "$CERT_DIR/localhost.pem" \
  "$APP_ORIGIN/seller/invite?rvx_ref=ABCDEF0123456789&rvx_store=ci-store")"
if [[ "$invite_status" != "200" ]]; then
  echo "Public seller invite route did not return HTTP 200 (HTTP $invite_status)." >&2
  echo "--- Public invite response ---" >&2
  curl --silent --show-error --include \
    --resolve "app.localhost:18444:127.0.0.1" \
    --cacert "$CERT_DIR/localhost.pem" \
    "$APP_ORIGIN/seller/invite?rvx_ref=ABCDEF0123456789&rvx_store=ci-store" >&2 || true
  echo "--- App container route and asset diagnostics ---" >&2
  compose exec -T app node --input-type=module -e '
    import { existsSync, readFileSync } from "node:fs";
    const asset = "/app/public/seller-invite.html";
    const compiled = "/app/dist/api/app.js";
    console.log(JSON.stringify({
      cwd: process.cwd(),
      inviteAssetExists: existsSync(asset),
      compiledAppExists: existsSync(compiled),
      compiledRouteRegistered: existsSync(compiled) && readFileSync(compiled, "utf8").includes("/seller/invite")
    }));
    const response = await fetch("http://127.0.0.1:3000/seller/invite?rvx_ref=ABCDEF0123456789");
    console.log(JSON.stringify({ directAppStatus: response.status, directAppBody: (await response.text()).slice(0, 500) }));
  ' >&2 || true
  exit 1
fi

catalogue_status="$(curl --silent --output /dev/null --write-out '%{http_code}' \
  --resolve "app.localhost:18444:127.0.0.1" \
  --cacert "$CERT_DIR/localhost.pem" \
  "$APP_ORIGIN/api/public/marketplace/catalogue")"
if [[ "$catalogue_status" != "200" ]]; then
  echo "Real public marketplace API did not return HTTP 200 (HTTP $catalogue_status)." >&2
  exit 1
fi

login_headers="$(curl --silent --show-error --dump-header - --output /dev/null \
  --resolve "app.localhost:18444:127.0.0.1" \
  --cacert "$CERT_DIR/localhost.pem" \
  "$APP_ORIGIN/auth/login")"
printf '%s' "$login_headers" | tr -d '\r' |
  grep -Eiq '^location: https://keycloak\.localhost:18443/realms/rinovyx-local/protocol/openid-connect/auth'

echo "RINOVYX local runtime smoke passed: real app health, real Keycloak discovery, public marketplace, OIDC-protected seller page, and BFF login redirect."
