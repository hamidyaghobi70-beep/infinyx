import { Pool } from "pg";

function required(name) {
  const value = process.env[name];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Missing local bootstrap configuration: ${name}`);
  }
  return value;
}

const issuer = required("OIDC_ISSUER");
const realm = required("KEYCLOAK_REALM");
const adminUsername = required("KEYCLOAK_ADMIN_USERNAME");
const adminPassword = required("KEYCLOAK_ADMIN_PASSWORD");
const ownerUsername = required("KEYCLOAK_OWNER_USERNAME");
const expectedUserId = required("RINOVYX_LOCAL_USER_ID");
const tenantId = required("RINOVYX_LOCAL_TENANT_ID");
const tenantName = required("RINOVYX_LOCAL_TENANT_NAME");
const appDatabasePassword = required("RINOVYX_APP_DB_PASSWORD");
const databaseUrl = required("DATABASE_URL");

const issuerUrl = new URL(issuer);
if (issuerUrl.protocol !== "https:" || issuerUrl.hostname !== "keycloak.localhost" ||
    issuerUrl.port !== "18443" || issuerUrl.pathname !== `/realms/${realm}` ||
    issuerUrl.search || issuerUrl.hash) {
  throw new Error("Local Keycloak issuer does not match the isolated runtime contract.");
}

async function waitForDiscovery() {
  const discoveryUrl = new URL(`${issuerUrl.pathname}/.well-known/openid-configuration`, issuerUrl.origin);
  let lastError;
  for (let attempt = 0; attempt < 90; attempt += 1) {
    try {
      const response = await fetch(discoveryUrl, { signal: AbortSignal.timeout(5000) });
      if (response.ok) {
        const metadata = await response.json();
        if (metadata.issuer !== issuer) throw new Error("Keycloak returned an unexpected issuer.");
        return;
      }
      lastError = new Error(`Keycloak discovery returned HTTP ${response.status}.`);
    } catch (error) {
      lastError = error;
    }
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error(`Local Keycloak did not become ready: ${lastError instanceof Error ? lastError.message : "unknown error"}`);
}

async function getAdminToken() {
  const tokenUrl = new URL("/realms/master/protocol/openid-connect/token", issuerUrl.origin);
  const form = new URLSearchParams({
    grant_type: "password",
    client_id: "admin-cli",
    username: adminUsername,
    password: adminPassword
  });
  const response = await fetch(tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form,
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error("Local Keycloak administrator authentication failed.");
  const body = await response.json();
  if (typeof body.access_token !== "string" || body.access_token.length < 20) {
    throw new Error("Local Keycloak returned an invalid administrator token.");
  }
  return body.access_token;
}

async function findImportedOwner(token) {
  const usersUrl = new URL(`/admin/realms/${encodeURIComponent(realm)}/users`, issuerUrl.origin);
  usersUrl.searchParams.set("username", ownerUsername);
  usersUrl.searchParams.set("exact", "true");
  const response = await fetch(usersUrl, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error("Unable to verify the imported local owner account.");
  const users = await response.json();
  if (!Array.isArray(users) || users.length !== 1 ||
      users[0]?.username !== ownerUsername || users[0]?.id !== expectedUserId) {
    throw new Error("Imported Keycloak owner does not match the local identity seed.");
  }
  return users[0].id;
}

async function provisionDatabase(subject) {
  const pool = new Pool({ connectionString: databaseUrl, ssl: false, max: 2 });
  try {
    const role = await pool.query(
      "SELECT rolcanlogin FROM pg_roles WHERE rolname = 'infinyx_app'"
    );
    if (role.rows.length !== 1) throw new Error("The migration-created infinyx_app role is missing.");

    const passwordStatement = await pool.query(
      "SELECT format('ALTER ROLE %I LOGIN PASSWORD %L', 'infinyx_app', $1::text) AS statement",
      [appDatabasePassword]
    );
    await pool.query(passwordStatement.rows[0].statement);

    await pool.query(
      "INSERT INTO public.users (id) VALUES ($1::uuid) ON CONFLICT (id) DO NOTHING",
      [expectedUserId]
    );
    await pool.query(
      "INSERT INTO public.user_external_identities (user_id, issuer, subject) VALUES ($1::uuid, $2, $3) ON CONFLICT DO NOTHING",
      [expectedUserId, issuer, subject]
    );
    const identity = await pool.query(
      "SELECT user_id::text AS user_id FROM public.user_external_identities WHERE issuer = $1 AND subject = $2",
      [issuer, subject]
    );
    if (identity.rows.length !== 1 || identity.rows[0].user_id !== expectedUserId) {
      throw new Error("The local external identity is already mapped to a different user.");
    }

    await pool.query(
      "INSERT INTO public.tenants (id, name, currency_code, currency_minor_unit_exponent) VALUES ($1::uuid, $2, 'EUR', 2) ON CONFLICT (id) DO NOTHING",
      [tenantId, tenantName]
    );
    const tenant = await pool.query(
      "SELECT name FROM public.tenants WHERE id = $1::uuid",
      [tenantId]
    );
    if (tenant.rows.length !== 1 || tenant.rows[0].name !== tenantName) {
      throw new Error("The local demo tenant id is already occupied by different data.");
    }

    await pool.query(
      "INSERT INTO public.tenant_memberships (tenant_id, user_id, internal_user_id, role) VALUES ($1::uuid, $2::text, $2::uuid, 'owner') ON CONFLICT DO NOTHING",
      [tenantId, expectedUserId]
    );
    const membership = await pool.query(
      "SELECT role, internal_user_id::text AS internal_user_id FROM public.tenant_memberships WHERE tenant_id = $1::uuid AND user_id = $2::text",
      [tenantId, expectedUserId]
    );
    if (membership.rows.length !== 1 ||
        membership.rows[0].role !== "owner" ||
        membership.rows[0].internal_user_id !== expectedUserId) {
      throw new Error("The local owner membership could not be verified.");
    }

    const loginRole = await pool.query(
      "SELECT rolcanlogin, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'infinyx_app'"
    );
    if (loginRole.rows[0]?.rolcanlogin !== true ||
        loginRole.rows[0]?.rolsuper !== false ||
        loginRole.rows[0]?.rolbypassrls !== false) {
      throw new Error("The local application database role is not a least-privilege login.");
    }

    const appUrl = new URL(databaseUrl);
    appUrl.username = "infinyx_app";
    appUrl.password = appDatabasePassword;
    const runtimePool = new Pool({ connectionString: appUrl.toString(), ssl: false, max: 1 });
    try {
      const runtimeIdentity = await runtimePool.query(
        "SELECT current_user AS session_role, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user"
      );
      if (runtimeIdentity.rows.length !== 1 ||
          runtimeIdentity.rows[0].session_role !== "infinyx_app" ||
          runtimeIdentity.rows[0].rolsuper !== false ||
          runtimeIdentity.rows[0].rolbypassrls !== false) {
        throw new Error("The application login did not connect with its intended least-privilege identity.");
      }
      await runtimePool.query("SELECT 1");
    } finally {
      await runtimePool.end();
    }
  } finally {
    await pool.end();
  }
}

await waitForDiscovery();
const adminToken = await getAdminToken();
const subject = await findImportedOwner(adminToken);
await provisionDatabase(subject);
process.stdout.write("RINOVYX local identity and owner workspace bootstrap verified.\\n");
