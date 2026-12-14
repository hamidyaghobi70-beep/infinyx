import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX durable buyer conversation persistence", () => {
  let adminPool: Pool;
  let appPool: Pool;
  let roleName: string;
  let tenantId: string;
  let foreignTenantId: string;
  let productId: string;
  let foreignProductId: string;
  let slug: string;
  let foreignSlug: string;

  const issueDigest = () => {
    const token = randomBytes(32).toString("hex");
    return { token, digest: createHash("sha256").update(Buffer.from(token, "hex")).digest() };
  };
  const createSession = async (targetSlug: string, targetProductId: string) => {
    const issued = issueDigest();
    const sessionId = randomUUID();
    const result = await appPool.query(
      `SELECT * FROM public.rinovyx_create_buyer_conversation_session(
        $1::text, $2::uuid, $3::uuid, $4::bytea, 'hana'
      )`,
      [targetSlug, targetProductId, sessionId, issued.digest]
    );
    return { ...issued, sessionId, row: result.rows[0] };
  };

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: databaseUrl, ssl: false });
    roleName = `buyer_conversation_${randomUUID().replaceAll("-", "")}`;
    const password = randomBytes(32).toString("hex");
    tenantId = `buyer-conversation-${randomUUID()}`;
    foreignTenantId = `buyer-conversation-foreign-${randomUUID()}`;
    productId = randomUUID();
    foreignProductId = randomUUID();
    slug = `buyer-${randomUUID().replaceAll("-", "").slice(0, 10)}`;
    foreignSlug = `other-${randomUUID().replaceAll("-", "").slice(0, 10)}`;

    await adminPool.query(
      `CREATE ROLE ${roleName} LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`
    );
    await adminPool.query(`GRANT USAGE ON SCHEMA public TO ${roleName}`);
    await adminPool.query(`GRANT infinyx_app TO ${roleName}`);

    await adminPool.query(
      `INSERT INTO public.tenants
        (id, name, currency_code, currency_minor_unit_exponent,
         storefront_slug, storefront_status, storefront_published_at)
       VALUES
        ($1, 'Buyer Conversation Store', 'IRR', 0, $3, 'published', clock_timestamp()),
        ($2, 'Foreign Buyer Conversation Store', 'IRR', 0, $4, 'published', clock_timestamp())`,
      [tenantId, foreignTenantId, slug, foreignSlug]
    );
    await adminPool.query(
      `INSERT INTO public.products
        (product_id, tenant_id, name, description, price_minor_units, availability_status, stock_quantity)
       VALUES
        ($1::uuid, $2, 'Conversation Product', 'پارچه کتان؛ سبک', 1200000, 'active', NULL),
        ($3::uuid, $4, 'Foreign Product', 'Foreign product description', 900000, 'active', NULL)`,
      [productId, tenantId, foreignProductId, foreignTenantId]
    );

    const appUrl = new URL(databaseUrl!);
    appUrl.username = roleName;
    appUrl.password = password;
    appPool = new Pool({ connectionString: appUrl.toString(), ssl: false });
  }, 30_000);

  afterAll(async () => {
    await appPool?.end();
    if (adminPool) {
      if (tenantId) await adminPool.query("DELETE FROM public.tenants WHERE id IN ($1, $2)", [tenantId, foreignTenantId]);
      if (roleName) {
        await adminPool.query(`DROP OWNED BY ${roleName}`);
        await adminPool.query(`DROP ROLE ${roleName}`);
      }
      await adminPool.end();
    }
  });

  it("creates a 24-hour session with only a SHA-256 token digest and server-resolved product facts", async () => {
    const issued = issueDigest();
    const sessionId = randomUUID();
    const result = await appPool.query(
      `SELECT * FROM public.rinovyx_create_buyer_conversation_session(
        $1::text, $2::uuid, $3::uuid, $4::bytea, 'hamid'
      )`,
      [slug, productId, sessionId, issued.digest]
    );
    expect(result.rows[0]).toMatchObject({
      session_id: sessionId,
      character_key: "hamid",
      store_name: "Buyer Conversation Store",
      product_name: "Conversation Product",
      product_description: "پارچه کتان؛ سبک",
      price_minor_units: "1200000",
      currency_code: "IRR"
    });
    const expiresAt = new Date(result.rows[0].expires_at).getTime();
    expect(expiresAt).toBeGreaterThan(Date.now() + 23 * 60 * 60 * 1000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 24 * 60 * 60 * 1000 + 5_000);
    const stored = await adminPool.query(
      "SELECT token_digest FROM public.rinovyx_buyer_conversation_sessions WHERE session_id = $1::uuid",
      [sessionId]
    );
    expect(stored.rows[0]?.token_digest).toEqual(issued.digest);
    expect(stored.rows[0]?.token_digest.toString("hex")).not.toBe(issued.token);
    const context = await appPool.query(
      "SELECT * FROM public.rinovyx_get_buyer_conversation_context($1::uuid, $2::bytea)",
      [sessionId, issued.digest]
    );
    expect(context.rows[0]).toMatchObject({
      character_key: "hamid",
      store_name: "Buyer Conversation Store",
      product_name: "Conversation Product"
    });
  });

  it("serializes turns, persists bounded history and rejects a concurrent buyer turn", async () => {
    const session = await createSession(slug, productId);
    const firstTurn = randomUUID();
    await appPool.query(
      `SELECT * FROM public.rinovyx_append_buyer_conversation_message(
        $1::uuid, $2::bytea, $3::uuid, $4::uuid, 'buyer', $5::text
      )`,
      [session.sessionId, session.digest, randomUUID(), firstTurn, "جنسش چیه؟"]
    );
    await expect(appPool.query(
      `SELECT * FROM public.rinovyx_append_buyer_conversation_message(
        $1::uuid, $2::bytea, $3::uuid, $4::uuid, 'buyer', $5::text
      )`,
      [session.sessionId, session.digest, randomUUID(), randomUUID(), "پیام هم‌زمان"]
    )).rejects.toMatchObject({ code: "55P03" });
    await appPool.query(
      `SELECT * FROM public.rinovyx_append_buyer_conversation_message(
        $1::uuid, $2::bytea, $3::uuid, $4::uuid, 'assistant', $5::text
      )`,
      [session.sessionId, session.digest, randomUUID(), firstTurn, "پارچه کتان در مشخصات ثبت شده است."]
    );
    const history = await appPool.query(
      "SELECT * FROM public.rinovyx_read_buyer_conversation_messages($1::uuid, $2::bytea)",
      [session.sessionId, session.digest]
    );
    expect(history.rows).toHaveLength(2);
    expect(history.rows.map(row => row.sequence_number)).toEqual([1, 2]);
    expect(history.rows.map(row => row.role)).toEqual(["buyer", "assistant"]);
  });

  it("enforces a database-backed per-session message window", async () => {
    const session = await createSession(slug, productId);
    for (let index = 0; index < 10; index += 1) {
      const turnId = randomUUID();
      await appPool.query(
        `SELECT * FROM public.rinovyx_append_buyer_conversation_message(
          $1::uuid, $2::bytea, $3::uuid, $4::uuid, 'buyer', $5::text
        )`,
        [session.sessionId, session.digest, randomUUID(), turnId, "پیام خریدار " + index]
      );
      await appPool.query(
        `SELECT * FROM public.rinovyx_append_buyer_conversation_message(
          $1::uuid, $2::bytea, $3::uuid, $4::uuid, 'assistant', $5::text
        )`,
        [session.sessionId, session.digest, randomUUID(), turnId, "پاسخ ثبت‌شده " + index]
      );
    }
    await expect(appPool.query(
      `SELECT * FROM public.rinovyx_append_buyer_conversation_message(
        $1::uuid, $2::bytea, $3::uuid, $4::uuid, 'buyer', $5::text
      )`,
      [session.sessionId, session.digest, randomUUID(), randomUUID(), "پیام یازدهم"]
    )).rejects.toMatchObject({ code: "P0001" });
  });

  it("reserves the final message slot for the assistant response", async () => {
    const session = await createSession(slug, productId);
    await adminPool.query(
      "UPDATE public.rinovyx_buyer_conversation_sessions SET message_count = 78 WHERE session_id = $1::uuid",
      [session.sessionId]
    );
    const turnId = randomUUID();
    const buyer = await appPool.query(
      `SELECT * FROM public.rinovyx_append_buyer_conversation_message(
        $1::uuid, $2::bytea, $3::uuid, $4::uuid, 'buyer', 'پیام پایانی خریدار'
      )`,
      [session.sessionId, session.digest, randomUUID(), turnId]
    );
    expect(buyer.rows[0]?.sequence_number).toBe(79);
    const assistant = await appPool.query(
      `SELECT * FROM public.rinovyx_append_buyer_conversation_message(
        $1::uuid, $2::bytea, $3::uuid, $4::uuid, 'assistant', 'پاسخ پایانی دستیار'
      )`,
      [session.sessionId, session.digest, randomUUID(), turnId]
    );
    expect(assistant.rows[0]?.sequence_number).toBe(80);
    await expect(appPool.query(
      `SELECT * FROM public.rinovyx_append_buyer_conversation_message(
        $1::uuid, $2::bytea, $3::uuid, $4::uuid, 'buyer', 'پیام اضافه'
      )`,
      [session.sessionId, session.digest, randomUUID(), randomUUID()]
    )).rejects.toMatchObject({ code: "54000" });
  });

  it("isolates sessions and tenants, rejects wrong credentials, and closes access", async () => {
    const session = await createSession(slug, productId);
    const foreign = await createSession(foreignSlug, foreignProductId);
    const wrongCredential = await appPool.query(
      "SELECT * FROM public.rinovyx_get_buyer_conversation_context($1::uuid, $2::bytea)",
      [session.sessionId, foreign.digest]
    );
    const wrongSession = await appPool.query(
      "SELECT * FROM public.rinovyx_read_buyer_conversation_messages($1::uuid, $2::bytea)",
      [foreign.sessionId, session.digest]
    );
    expect(wrongCredential.rows).toHaveLength(0);
    expect(wrongSession.rows).toHaveLength(0);
    const closed = await appPool.query(
      "SELECT public.rinovyx_close_buyer_conversation_session($1::uuid, $2::bytea) AS closed",
      [session.sessionId, session.digest]
    );
    expect(closed.rows[0]?.closed).toBe(true);
    const afterClose = await appPool.query(
      "SELECT * FROM public.rinovyx_get_buyer_conversation_context($1::uuid, $2::bytea)",
      [session.sessionId, session.digest]
    );
    expect(afterClose.rows).toHaveLength(0);
    await expect(appPool.query(
      `SELECT * FROM public.rinovyx_append_buyer_conversation_message(
        $1::uuid, $2::bytea, $3::uuid, $4::uuid, 'buyer', 'closed'
      )`,
      [session.sessionId, session.digest, randomUUID(), randomUUID()]
    )).rejects.toMatchObject({ code: "P0002" });
    expect(foreign.row.session_id).toBe(foreign.sessionId);
  });

  it("rejects reads and writes after the absolute session expiry", async () => {
    const session = await createSession(slug, productId);
    await adminPool.query(
      `UPDATE public.rinovyx_buyer_conversation_sessions
          SET created_at = cutoff.expiry_at - interval '24 hours',
              expires_at = cutoff.expiry_at
         FROM (SELECT clock_timestamp() - interval '1 second' AS expiry_at) AS cutoff
        WHERE session_id = $1::uuid`,
      [session.sessionId]
    );
    const context = await appPool.query(
      "SELECT * FROM public.rinovyx_get_buyer_conversation_context($1::uuid, $2::bytea)",
      [session.sessionId, session.digest]
    );
    expect(context.rows).toHaveLength(0);
    await expect(appPool.query(
      `SELECT * FROM public.rinovyx_append_buyer_conversation_message(
        $1::uuid, $2::bytea, $3::uuid, $4::uuid, 'buyer', 'بعد از انقضا'
      )`,
      [session.sessionId, session.digest, randomUUID(), randomUUID()]
    )).rejects.toMatchObject({ code: "P0002" });
  });

  it("rejects unpublished stores and unavailable products", async () => {
    const existingSession = await createSession(slug, productId);
    await adminPool.query(
      "UPDATE public.products SET availability_status = 'inactive' WHERE tenant_id = $1 AND product_id = $2::uuid",
      [tenantId, productId]
    );
    await expect(appPool.query(
      `SELECT * FROM public.rinovyx_create_buyer_conversation_session(
        $1::text, $2::uuid, $3::uuid, $4::bytea, 'hana'
      )`,
      [slug, productId, randomUUID(), issueDigest().digest]
    )).rejects.toMatchObject({ code: "P0002" });
    await expect(appPool.query(
      `SELECT * FROM public.rinovyx_append_buyer_conversation_message(
        $1::uuid, $2::bytea, $3::uuid, $4::uuid, 'buyer', 'product is inactive'
      )`,
      [existingSession.sessionId, existingSession.digest, randomUUID(), randomUUID()]
    )).rejects.toMatchObject({ code: "P0002" });
    await adminPool.query(
      "UPDATE public.products SET availability_status = 'active' WHERE tenant_id = $1 AND product_id = $2::uuid",
      [tenantId, productId]
    );
    await adminPool.query(
      "UPDATE public.tenants SET storefront_status = 'suspended', storefront_published_at = NULL WHERE id = $1",
      [tenantId]
    );
    await expect(appPool.query(
      `SELECT * FROM public.rinovyx_create_buyer_conversation_session(
        $1::text, $2::uuid, $3::uuid, $4::bytea, 'hana'
      )`,
      [slug, productId, randomUUID(), issueDigest().digest]
    )).rejects.toMatchObject({ code: "P0002" });
    await adminPool.query(
      "UPDATE public.tenants SET storefront_status = 'published', storefront_published_at = clock_timestamp() WHERE id = $1",
      [tenantId]
    );
  });

  it("purges only sessions closed beyond the 30-day retention window", async () => {
    const stale = await createSession(slug, productId);
    const staleTurn = randomUUID();
    await appPool.query(
      `SELECT * FROM public.rinovyx_append_buyer_conversation_message(
        $1::uuid, $2::bytea, $3::uuid, $4::uuid, 'buyer', 'retention fixture'
      )`,
      [stale.sessionId, stale.digest, randomUUID(), staleTurn]
    );
    await appPool.query(
      `SELECT * FROM public.rinovyx_append_buyer_conversation_message(
        $1::uuid, $2::bytea, $3::uuid, $4::uuid, 'assistant', 'retention response'
      )`,
      [stale.sessionId, stale.digest, randomUUID(), staleTurn]
    );
    await adminPool.query(
      "UPDATE public.rinovyx_buyer_conversation_sessions SET closed_at = clock_timestamp() - interval '31 days' WHERE session_id = $1::uuid",
      [stale.sessionId]
    );
    const currentSession = await createSession(slug, productId);
    expect(currentSession.row.session_id).toBe(currentSession.sessionId);
    const remaining = await adminPool.query(
      "SELECT count(*)::integer AS count FROM public.rinovyx_buyer_conversation_sessions WHERE session_id = $1::uuid",
      [stale.sessionId]
    );
    expect(remaining.rows[0]?.count).toBe(0);
    const removedMessages = await adminPool.query(
      "SELECT count(*)::integer AS count FROM public.rinovyx_buyer_conversation_messages WHERE session_id = $1::uuid",
      [stale.sessionId]
    );
    expect(removedMessages.rows[0]?.count).toBe(0);
  });

  it("does not grant the runtime role direct table access", async () => {
    const privileges = await adminPool.query(
      `SELECT
         has_table_privilege('infinyx_app', 'public.rinovyx_buyer_conversation_sessions', 'SELECT') AS sessions_select,
         has_table_privilege('infinyx_app', 'public.rinovyx_buyer_conversation_sessions', 'INSERT') AS sessions_insert,
         has_table_privilege('infinyx_app', 'public.rinovyx_buyer_conversation_messages', 'SELECT') AS messages_select,
         has_table_privilege('infinyx_app', 'public.rinovyx_buyer_conversation_messages', 'INSERT') AS messages_insert,
         has_function_privilege('infinyx_app', 'public.rinovyx_create_buyer_conversation_session(text,uuid,uuid,bytea,text)', 'EXECUTE') AS create_function,
         has_function_privilege('infinyx_app', 'public.rinovyx_append_buyer_conversation_message(uuid,bytea,uuid,uuid,text,text)', 'EXECUTE') AS append_function`
    );
    expect(privileges.rows[0]).toEqual({
      sessions_select: false, sessions_insert: false,
      messages_select: false, messages_insert: false,
      create_function: true, append_function: true
    });
    await expect(appPool.query("SELECT * FROM public.rinovyx_buyer_conversation_sessions"))
      .rejects.toMatchObject({ code: "42501" });
  });
});
