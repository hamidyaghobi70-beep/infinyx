import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { decryptBuyerContactField, encryptBuyerContact } from "../../src/security/rinovyx-buyer-contact-encryption.js";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);
const originalEncryptionKey = process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY;

afterEach(() => {
  if (originalEncryptionKey === undefined) delete process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY;
  else process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = originalEncryptionKey;


});

const testEncryptionKey = Buffer.alloc(32, 0x5a).toString("base64");

async function deleteAgenticQuotaState(pool: Pool, tenantId: string): Promise<void> {
  await pool.query("DELETE FROM public.rinovyx_agentic_engine_quota_usage WHERE tenant_id = $1", [tenantId]);
  await pool.query("DELETE FROM public.rinovyx_agentic_engine_quota_policies WHERE tenant_id = $1", [tenantId]);
}

async function insertEncryptedWebsiteCustomer(
  pool: Pool,
  tenantId: string,
  customerId: string,
  fields: { name: string; email: string | null; phone: string | null; notes: string | null; address?: string | null; postalCode?: string | null }
): Promise<void> {
  process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = testEncryptionKey;
  const encrypted = encryptBuyerContact(fields);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.rinovyx_buyer_name_ciphertext', $1, true)", [encrypted.name]);
    await client.query("SELECT set_config('app.rinovyx_buyer_email_ciphertext', $1, true)", [encrypted.email ?? ""]);
    await client.query("SELECT set_config('app.rinovyx_buyer_phone_ciphertext', $1, true)", [encrypted.phone ?? ""]);
    await client.query("SELECT set_config('app.rinovyx_buyer_notes_ciphertext', $1, true)", [encrypted.notes ?? ""]);
    await client.query("SELECT set_config('app.rinovyx_buyer_address_ciphertext', $1, true)", [encrypted.address ?? ""]);
    await client.query("SELECT set_config('app.rinovyx_buyer_postal_code_ciphertext', $1, true)", [encrypted.postalCode ?? ""]);
    await client.query(
      `INSERT INTO public.customers
        (customer_id, tenant_id, record_type, name, email, phone, source, notes)
       VALUES ($1::uuid, $2, 'customer', 'خریدار خصوصی', NULL, NULL, 'website', NULL)`,
      [customerId, tenantId]
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}



postgresDescribe("RINOVYX private storefront buyer contacts", () => {
  const adminPool = new Pool({ connectionString: databaseUrl, max: 2 });
  afterAll(async () => { await adminPool.end(); });
  it("uses accepted deposit terms and verified receipt—not the legacy contact timestamp—as the storefront contact gate", async () => {
    const result = await adminPool.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.rinovyx_get_storefront_buyer_contact_ciphertext(text, uuid)'::regprocedure) AS definition"
    );
    const normalized = result.rows[0]?.definition.replace(/\s+/gu, " ").toLowerCase() ?? "";
    expect(normalized).toContain("orders.buyer_terms_version = 'storefront-deposit-v1'");
    expect(normalized).toContain("orders.buyer_terms_accepted_at is not null");
    expect(normalized).toContain("event.event_type = 'deposit_verified'");
    expect(normalized).toContain("rejected.event_type = 'seller_rejected'");
    expect(normalized).not.toContain("buyer_contact_shared_at is not null");
  });


  it("redacts website buyer details from seller-visible customers and preserves them privately", async () => {
    const tenantId = `buyer-privacy-${randomUUID()}`;
    const customerId = randomUUID();
    try {
      await adminPool.query("INSERT INTO public.tenants (id, name) VALUES ($1, $2)", [tenantId, "Buyer privacy integration test"]);
      await insertEncryptedWebsiteCustomer(adminPool, tenantId, customerId, {
        name: "Buyer Example", email: "buyer@example.test",
        phone: "+989121234567", notes: "Private delivery note",
        address: "خیابان نمونه، پلاک ۱۲", postalCode: "1234567890"
      });
      const sellerView = await adminPool.query(
        `SELECT name, email, phone, notes, source FROM public.customers
          WHERE tenant_id = $1 AND customer_id = $2::uuid`, [tenantId, customerId]
      );
      expect(sellerView.rows).toEqual([{ name: "خریدار خصوصی", email: null, phone: null, notes: null, source: "website" }]);
      const privateView = await adminPool.query(
        `SELECT buyer_name, buyer_email, buyer_phone, buyer_notes,
                buyer_name_ciphertext, buyer_email_ciphertext,
                buyer_phone_ciphertext, buyer_notes_ciphertext,
                buyer_address_ciphertext, buyer_postal_code_ciphertext
           FROM public.rinovyx_private_buyer_contacts
          WHERE tenant_id = $1 AND customer_id = $2::uuid`, [tenantId, customerId]
      );
      expect(privateView.rows).toHaveLength(1);
      expect(privateView.rows[0]).toMatchObject({
        buyer_name: "خریدار خصوصی", buyer_email: null, buyer_phone: null, buyer_notes: null
      });
      expect(decryptBuyerContactField(privateView.rows[0]!.buyer_name_ciphertext, "name")).toBe("Buyer Example");
      expect(decryptBuyerContactField(privateView.rows[0]!.buyer_email_ciphertext, "email")).toBe("buyer@example.test");
      expect(decryptBuyerContactField(privateView.rows[0]!.buyer_phone_ciphertext, "phone")).toBe("+989121234567");
      expect(decryptBuyerContactField(privateView.rows[0]!.buyer_notes_ciphertext, "notes")).toBe("Private delivery note");
      expect(decryptBuyerContactField(privateView.rows[0]!.buyer_address_ciphertext, "address")).toBe("خیابان نمونه، پلاک ۱۲");
      expect(decryptBuyerContactField(privateView.rows[0]!.buyer_postal_code_ciphertext, "postalCode")).toBe("1234567890");
    } finally { await deleteAgenticQuotaState(adminPool, tenantId);
      await adminPool.query("DELETE FROM public.tenants WHERE id = $1", [tenantId]); }
  });

  it("does not accept seller-entered campaign codes as proof of seller-owned acquisition", async () => {
    const tenantId = `buyer-contact-seller-owned-${randomUUID()}`;
    const customerId = randomUUID();
    const campaignId = randomUUID();
    const orderId = randomUUID();
    const sourceCode = `TEST${randomUUID().replace(/-/gu, "").slice(0, 12).toUpperCase()}`;
    try {
      await adminPool.query("INSERT INTO public.tenants (id, name) VALUES ($1, $2)", [
        tenantId, "Verified seller-owned buyer contact integration test"
      ]);
      await adminPool.query(
        `INSERT INTO public.marketing_campaigns
          (campaign_id, tenant_id, name, objective, channel, status, source_code)
         VALUES ($1::uuid, $2, 'Verified seller campaign', 'Prove seller-owned acquisition', 'instagram', 'active', $3)`,
        [campaignId, tenantId, sourceCode]
      );
      await insertEncryptedWebsiteCustomer(adminPool, tenantId, customerId, {
        name: "Seller-Owned Buyer",
        email: "seller-owned@example.test",
        phone: "+989120000098",
        notes: "Seller-owned contact"
      });
      await adminPool.query(
        "UPDATE public.customers SET campaign_id = $1::uuid WHERE tenant_id = $2 AND customer_id = $3::uuid",
        [campaignId, tenantId, customerId]
      );
      const attributionClient = await adminPool.connect();
      try {
        // Execute as the application session role so SECURITY DEFINER's trusted
        // attribution update is distinguishable from a direct owner mutation.
        await attributionClient.query("SET SESSION AUTHORIZATION infinyx_app");
        const attribution = await attributionClient.query(
          "SELECT public.rinovyx_record_seller_campaign_acquisition($1, $2::uuid, $3::uuid) AS recorded",
          [tenantId, customerId, campaignId]
        );
        expect(attribution.rows).toEqual([{ recorded: false }]);
      } finally {
        await attributionClient.query("RESET SESSION AUTHORIZATION").catch(() => undefined);
        attributionClient.release();
      }

      await adminPool.query(
        `INSERT INTO public.orders
          (order_id, tenant_id, customer_id, status, currency_code,
           currency_minor_unit_exponent, subtotal_minor_units, total_minor_units,
           order_origin, buyer_terms_version, buyer_terms_accepted_at, buyer_contact_shared_at)
         VALUES ($1::uuid, $2, $3::uuid, 'draft', 'IRR', 0, 0, 0,
                 'merchant_panel', 'storefront-direct-settlement-v1', clock_timestamp(), clock_timestamp())`,
        [orderId, tenantId, customerId]
      );

      const client = await adminPool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
        const result = await client.query(
          "SELECT public.rinovyx_get_storefront_buyer_contact_ciphertext($1, $2::uuid) AS contact",
          [tenantId, orderId]
        );
        expect(result.rows).toHaveLength(1);
        expect(result.rows[0]!.contact).toBeNull();
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    } finally {
      await adminPool.query("DELETE FROM public.orders WHERE tenant_id = $1", [tenantId]);
      await adminPool.query("DELETE FROM public.customers WHERE tenant_id = $1", [tenantId]);
      await adminPool.query("DELETE FROM public.marketing_campaigns WHERE tenant_id = $1", [tenantId]);
      await deleteAgenticQuotaState(adminPool, tenantId);
      await adminPool.query("DELETE FROM public.tenants WHERE id = $1", [tenantId]);
    }
  });

  it("withholds buyer contact before deposit verification regardless of acquisition provenance", async () => {
    const tenantId = `buyer-contact-provenance-${randomUUID()}`;
    const customerId = randomUUID();
    const orderId = randomUUID();
    try {
      await adminPool.query("INSERT INTO public.tenants (id, name) VALUES ($1, $2)", [
        tenantId, "Buyer contact provenance integration test"
      ]);
      await insertEncryptedWebsiteCustomer(adminPool, tenantId, customerId, {
        name: "Unknown Provenance Buyer",
        email: "unknown@example.test",
        phone: "+989120000099",
        notes: "Must remain private",
        address: "خیابان نمونه، پلاک ۱۲",
        postalCode: "1234567890"
      });
      const client = await adminPool.connect();
      try {
        await client.query("BEGIN");
        const contactRows = await client.query<{ buyer_address_ciphertext: string | null }>(
          "SELECT buyer_address_ciphertext FROM public.rinovyx_private_buyer_contacts WHERE tenant_id = $1 AND customer_id = $2::uuid",
          [tenantId, customerId]
        );
        expect(contactRows.rows[0]?.buyer_address_ciphertext).toMatch(/^v1\./u);
        await client.query(
          "SELECT set_config('app.rinovyx_buyer_address_ciphertext', $1, true)",
          [contactRows.rows[0]!.buyer_address_ciphertext]
        );
        await client.query(
          `INSERT INTO public.orders
            (order_id, tenant_id, customer_id, status, currency_code,
             currency_minor_unit_exponent, subtotal_minor_units, total_minor_units,
             order_origin, buyer_terms_version, buyer_terms_accepted_at, buyer_contact_shared_at)
           VALUES ($1::uuid, $2, $3::uuid, 'draft', 'IRR', 0, 0, 0,
                   'merchant_panel', 'storefront-direct-settlement-v1', clock_timestamp(), clock_timestamp())`,
          [orderId, tenantId, customerId]
        );
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
        const result = await client.query(
          "SELECT public.rinovyx_get_storefront_buyer_contact_ciphertext($1, $2::uuid) AS contact",
          [tenantId, orderId]
        );
        expect(result.rows).toEqual([{ contact: null }]);
        const shipping = await client.query(
          "SELECT public.rinovyx_get_storefront_buyer_shipping_details_ciphertext($1, $2::uuid) AS shipping",
          [tenantId, orderId]
        );
        // Unknown-provenance orders cannot expose either buyer contact or shipping details.
        expect(shipping.rows[0]!.shipping).toBeNull();
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    } finally {
      await adminPool.query("DELETE FROM public.orders WHERE tenant_id = $1", [tenantId]);
      await adminPool.query("DELETE FROM public.customers WHERE tenant_id = $1", [tenantId]);
      await deleteAgenticQuotaState(adminPool, tenantId);
      await adminPool.query("DELETE FROM public.tenants WHERE id = $1", [tenantId]);
    }
  });

  it("prevents seller-side updates from restoring website buyer PII or changing its source", async () => {
    const tenantId = `buyer-privacy-update-${randomUUID()}`;
    const customerId = randomUUID();
    try {
      await adminPool.query("INSERT INTO public.tenants (id, name) VALUES ($1, $2)", [tenantId, "Buyer privacy update test"]);
      await insertEncryptedWebsiteCustomer(adminPool, tenantId, customerId, {
        name: "Original Buyer", email: "original@example.test",
        phone: "+989121111111", notes: null
      });
      await adminPool.query(
        `UPDATE public.customers
            SET name = 'Leaked Buyer', email = 'leaked@example.test',
                phone = '+989129999999', notes = 'attempted leak', source = 'manual'
          WHERE tenant_id = $1 AND customer_id = $2::uuid`, [tenantId, customerId]
      );
      const result = await adminPool.query(
        `SELECT name, email, phone, notes, source FROM public.customers
          WHERE tenant_id = $1 AND customer_id = $2::uuid`, [tenantId, customerId]
      );
      expect(result.rows).toEqual([{ name: "خریدار خصوصی", email: null, phone: null, notes: null, source: "website" }]);
    } finally { await deleteAgenticQuotaState(adminPool, tenantId);
      await adminPool.query("DELETE FROM public.tenants WHERE id = $1", [tenantId]); }
  });

  it("keeps the private contact table inaccessible to the runtime seller role", async () => {
    const result = await adminPool.query(`
      SELECT relation.relrowsecurity AS rls_enabled,
             relation.relforcerowsecurity AS rls_forced,
             has_table_privilege('infinyx_app', relation.oid, 'SELECT') AS can_select,
             has_table_privilege('infinyx_app', relation.oid, 'INSERT') AS can_insert,
             has_table_privilege('infinyx_app', relation.oid, 'UPDATE') AS can_update
        FROM pg_class relation
       WHERE relation.oid = 'public.rinovyx_private_buyer_contacts'::regclass
    `);
    expect(result.rows).toEqual([{ rls_enabled: true, rls_forced: true, can_select: false, can_insert: false, can_update: false }]);
  });
  it("rejects direct storefront inserts even when the transaction-local writer marker is spoofed", async () => {
    const tenantId = `buyer-order-notes-${randomUUID()}`;
    const customerId = randomUUID();
    const orderId = randomUUID();
    try {
      await adminPool.query("INSERT INTO public.tenants (id, name) VALUES ($1, $2)", [tenantId, "Buyer order notes privacy test"]);
      await adminPool.query(
        `INSERT INTO public.customers
          (customer_id, tenant_id, record_type, name, source)
         VALUES ($1::uuid, $2, 'customer', 'Test buyer', 'manual')`,
        [customerId, tenantId]
      );
      const directInsertClient = await adminPool.connect();
      try {
        await directInsertClient.query("BEGIN");
        await directInsertClient.query(
          "SELECT set_config('app.rinovyx_order_intent_authorized', 'v1', true)"
        );
        await expect(directInsertClient.query(
          `INSERT INTO public.orders
            (order_id, tenant_id, customer_id, status, currency_code,
             currency_minor_unit_exponent, subtotal_minor_units, total_minor_units,
             order_origin, notes)
           VALUES ($1::uuid, $2, $3::uuid, 'draft', 'IRR', 0, 0, 0,
                   'storefront', 'private delivery instruction')`,
          [orderId, tenantId, customerId]
        )).rejects.toMatchObject({ code: "42501" });
        await directInsertClient.query("ROLLBACK");
      } catch (error) {
        await directInsertClient.query("ROLLBACK");
        throw error;
      } finally {
        directInsertClient.release();
      }
      const rejected = await adminPool.query(
        "SELECT order_id FROM public.orders WHERE tenant_id = $1 AND order_id = $2::uuid",
        [tenantId, orderId]
      );
      expect(rejected.rows).toHaveLength(0);
      const inserted = await adminPool.query(
        `SELECT order_origin, notes FROM public.orders
          WHERE tenant_id = $1 AND order_id = $2::uuid`,
        [tenantId, orderId]
      );
      expect(inserted.rows).toEqual([]);

      await adminPool.query(
        `UPDATE public.orders
            SET order_origin = 'merchant_panel', notes = 'attempted seller-visible disclosure'
          WHERE tenant_id = $1 AND order_id = $2::uuid`,
        [tenantId, orderId]
      );
      const updated = await adminPool.query(
        `SELECT order_origin, notes FROM public.orders
          WHERE tenant_id = $1 AND order_id = $2::uuid`,
        [tenantId, orderId]
      );
      expect(updated.rows).toEqual([]);
    } finally {
      await adminPool.query("DELETE FROM public.orders WHERE tenant_id = $1", [tenantId]);
      await adminPool.query("DELETE FROM public.customers WHERE tenant_id = $1", [tenantId]);
      await deleteAgenticQuotaState(adminPool, tenantId);
      await adminPool.query("DELETE FROM public.tenants WHERE id = $1", [tenantId]);
    }
  });

  it("publishes only available products and disables legacy mediated buyer-order SQL functions", async () => {
    const result = await adminPool.query<{ storefront_definition: string; order_definition: string; storefront_public_execute: boolean; storefront_runtime_execute: boolean; order_public_execute: boolean; order_runtime_execute: boolean; encrypted_order_definition: string; encrypted_order_public_execute: boolean; encrypted_order_runtime_execute: boolean; attributed_order_wrapper_definition: string; attributed_order_wrapper_public_execute: boolean; attributed_order_wrapper_runtime_execute: boolean; legacy_direct_runtime_execute: boolean; buyer_contact_read_definition: string; buyer_contact_read_public_execute: boolean; buyer_contact_read_runtime_execute: boolean; buyer_shipping_read_definition: string; buyer_shipping_read_public_execute: boolean; buyer_shipping_read_runtime_execute: boolean }>(`
      SELECT pg_get_functiondef('public.rinovyx_get_public_storefront(text)'::regprocedure) AS storefront_definition,
             pg_get_functiondef('public.rinovyx_submit_public_storefront_order(text,text,text,text,text,jsonb,text,text)'::regprocedure) AS order_definition,
             EXISTS (
               SELECT 1 FROM pg_proc p
               CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
               WHERE p.oid = 'public.rinovyx_get_public_storefront(text)'::regprocedure
                 AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
             ) AS storefront_public_execute,
             has_function_privilege('infinyx_app', 'public.rinovyx_get_public_storefront(text)', 'EXECUTE') AS storefront_runtime_execute,
             EXISTS (
               SELECT 1 FROM pg_proc p
               CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
               WHERE p.oid = 'public.rinovyx_submit_public_storefront_order(text,text,text,text,text,jsonb,text,text)'::regprocedure
                 AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
             ) AS order_public_execute,
             has_function_privilege('infinyx_app', 'public.rinovyx_submit_public_storefront_order(text,text,text,text,text,jsonb,text,text)', 'EXECUTE') AS order_runtime_execute,
             pg_get_functiondef('public.rinovyx_submit_encrypted_direct_settlement_order_intent(text,text,text,text,text,jsonb,text,text,text,boolean)'::regprocedure) AS encrypted_order_definition,
             EXISTS (
               SELECT 1 FROM pg_proc p
               CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
               WHERE p.oid = 'public.rinovyx_submit_encrypted_direct_settlement_order_intent(text,text,text,text,text,jsonb,text,text,text,boolean)'::regprocedure
                 AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
             ) AS encrypted_order_public_execute,
             has_function_privilege('infinyx_app', 'public.rinovyx_submit_encrypted_direct_settlement_order_intent(text,text,text,text,text,jsonb,text,text,text,boolean)', 'EXECUTE') AS encrypted_order_runtime_execute,
             pg_get_functiondef('public.rinovyx_submit_encrypted_direct_settlement_order_intent(text,text,text,text,text,text,text,jsonb,text,text,text,boolean)'::regprocedure) AS address_aware_order_definition,
             has_function_privilege('infinyx_app', 'public.rinovyx_submit_encrypted_direct_settlement_order_intent(text,text,text,text,text,text,text,jsonb,text,text,text,boolean)', 'EXECUTE') AS address_aware_order_runtime_execute,
             has_function_privilege('infinyx_app', 'public.rinovyx_submit_encrypted_direct_settlement_order_intent(text,text,text,text,text,jsonb,text,text,text,boolean,text)', 'EXECUTE') AS legacy_attributed_order_runtime_execute,
             pg_get_functiondef('public.rinovyx_submit_encrypted_direct_settlement_order_intent(text,text,text,text,text,text,text,jsonb,text,text,text,boolean,text)'::regprocedure) AS attributed_order_wrapper_definition,
             EXISTS (
               SELECT 1 FROM pg_proc p
               CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
               WHERE p.oid = 'public.rinovyx_submit_encrypted_direct_settlement_order_intent(text,text,text,text,text,text,text,jsonb,text,text,text,boolean,text)'::regprocedure
                 AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
             ) AS attributed_order_wrapper_public_execute,
             has_function_privilege('infinyx_app', 'public.rinovyx_submit_encrypted_direct_settlement_order_intent(text,text,text,text,text,text,text,jsonb,text,text,text,boolean,text)', 'EXECUTE') AS attributed_order_wrapper_runtime_execute,
             (SELECT pg_get_userbyid(p.proowner) FROM pg_proc p WHERE p.oid = 'public.rinovyx_submit_encrypted_direct_settlement_order_intent(text,text,text,text,text,text,text,jsonb,text,text,text,boolean,text)'::regprocedure) AS attributed_order_wrapper_owner,
             (SELECT p.proacl::text FROM pg_proc p WHERE p.oid = 'public.rinovyx_submit_encrypted_direct_settlement_order_intent(text,text,text,text,text,text,text,jsonb,text,text,text,boolean,text)'::regprocedure) AS attributed_order_wrapper_acl,
             has_function_privilege('infinyx_app', 'public.rinovyx_submit_direct_settlement_order_intent(text,text,text,text,text,jsonb,text,text,text,boolean)', 'EXECUTE') AS legacy_direct_runtime_execute,
             pg_get_functiondef('public.rinovyx_get_storefront_buyer_contact_ciphertext(text,uuid)'::regprocedure) AS buyer_contact_read_definition,
             EXISTS (
               SELECT 1 FROM pg_proc p
               CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
               WHERE p.oid = 'public.rinovyx_get_storefront_buyer_contact_ciphertext(text,uuid)'::regprocedure
                 AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
             ) AS buyer_contact_read_public_execute,
             has_function_privilege('infinyx_app', 'public.rinovyx_get_storefront_buyer_contact_ciphertext(text,uuid)', 'EXECUTE') AS buyer_contact_read_runtime_execute,
             pg_get_functiondef('public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(text,uuid)'::regprocedure) AS buyer_shipping_read_definition,
             EXISTS (
               SELECT 1 FROM pg_proc p
               CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
               WHERE p.oid = 'public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(text,uuid)'::regprocedure
                 AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
             ) AS buyer_shipping_read_public_execute,
             has_function_privilege('infinyx_app', 'public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(text,uuid)', 'EXECUTE') AS buyer_shipping_read_runtime_execute
    `);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]!.storefront_definition).toMatch(/availability_status\s*=\s*'active'/iu);
    expect(result.rows[0]!.storefront_definition).toMatch(/stock_quantity\s+IS\s+NULL/iu);
    expect(result.rows[0]!.storefront_definition).toMatch(/stock_quantity\s*>\s*0/iu);
    expect(result.rows[0]!.storefront_definition).toMatch(/business_city/iu);
    expect(result.rows[0]!.storefront_definition).not.toMatch(/public_business_(email|phone)/iu);
    expect(result.rows[0]!.order_definition).toMatch(/availability_status\s*=\s*'active'/iu);
    expect(result.rows[0]!.order_definition).toMatch(/stock_quantity\s+IS\s+NULL/iu);
    expect(result.rows[0]!.order_definition).toMatch(/stock_quantity\s*>?=\s*item_quantity/iu);
    expect(result.rows[0]!.storefront_public_execute).toBe(false);
    expect(result.rows[0]!.storefront_runtime_execute).toBe(true);
    expect(result.rows[0]!.order_public_execute).toBe(false);
    expect(result.rows[0]!.order_runtime_execute).toBe(false);
    expect(result.rows[0]!.encrypted_order_definition).toMatch(/buyer_name !~ '\^v1\[\.\]/u);
    expect(result.rows[0]!.encrypted_order_definition).toMatch(/set_config\('app\.rinovyx_buyer_name_ciphertext'/u);
    expect(result.rows[0]!.encrypted_order_public_execute).toBe(false);
    expect(result.rows[0]!.encrypted_order_runtime_execute).toBe(false);
    expect(result.rows[0]!.address_aware_order_definition).toMatch(/app\.rinovyx_buyer_address_ciphertext/u);
    expect(result.rows[0]!.address_aware_order_runtime_execute).toBe(false);
    expect(result.rows[0]!.legacy_attributed_order_runtime_execute).toBe(false);
    expect(result.rows[0]!.attributed_order_wrapper_definition).toMatch(/app\.rinovyx_attribution_proof_digest/u);
    expect(result.rows[0]!.attributed_order_wrapper_public_execute).toBe(false);
    expect(result.rows[0]!.attributed_order_wrapper_runtime_execute,
      JSON.stringify({
        owner: result.rows[0]!.attributed_order_wrapper_owner,
        acl: result.rows[0]!.attributed_order_wrapper_acl
      })).toBe(false);
    expect(result.rows[0]!.legacy_direct_runtime_execute).toBe(false);
    expect(result.rows[0]!.buyer_contact_read_definition).toMatch(/orders\.buyer_terms_version\s*=\s*'storefront-deposit-v1'/iu);
    expect(result.rows[0]!.buyer_contact_read_definition).toMatch(/orders\.buyer_terms_accepted_at IS NOT NULL/iu);
    expect(result.rows[0]!.buyer_contact_read_definition).not.toMatch(/buyer_contact_shared_at IS NOT NULL/iu);
    expect(result.rows[0]!.buyer_contact_read_definition).toMatch(/orders\.status\s+IN\s*\('draft',\s*'confirmed',\s*'fulfilled'\)/iu);
    expect(result.rows[0]!.buyer_contact_read_definition).toMatch(/event_type = 'deposit_verified'/iu);
    expect(result.rows[0]!.buyer_contact_read_definition).toMatch(/seller_rejected/iu);
    expect(result.rows[0]!.buyer_contact_read_definition).not.toMatch(/acquisition_class_snapshot|acquisition_actor_snapshot|acquisition_evidence_id_snapshot|acquisition_recorded_at_snapshot/iu);
    expect(result.rows[0]!.buyer_contact_read_definition).toMatch(/buyer_name_ciphertext/iu);
    expect(result.rows[0]!.buyer_contact_read_public_execute).toBe(false);
    expect(result.rows[0]!.buyer_contact_read_runtime_execute).toBe(true);
    expect(result.rows[0]!.buyer_shipping_read_definition).toMatch(/buyer_shipping_details_shared_at IS NOT NULL/iu);
    expect(result.rows[0]!.buyer_shipping_read_definition).toMatch(/event_type = 'deposit_verified'/iu);
    expect(result.rows[0]!.buyer_shipping_read_definition).toMatch(/seller_rejected/iu);
    expect(result.rows[0]!.buyer_shipping_read_definition).toMatch(/orders\.buyer_terms_version = 'storefront-deposit-v1'/iu);
    expect(result.rows[0]!.buyer_shipping_read_definition).toMatch(/orders\.buyer_terms_version = 'storefront-direct-settlement-v1'/iu);
    expect(result.rows[0]!.buyer_shipping_read_definition).toMatch(/orders\.status\s+IN\s*\('confirmed',\s*'fulfilled'\)/iu);
    expect(result.rows[0]!.buyer_shipping_read_definition).toMatch(/OR\s*\(\s*orders\.buyer_terms_version = 'storefront-direct-settlement-v1'/iu);
    expect(result.rows[0]!.buyer_shipping_read_public_execute).toBe(false);
    expect(result.rows[0]!.buyer_shipping_read_runtime_execute).toBe(true);

    const sellerContact = await adminPool.query<{
      definition: string;
      public_execute: boolean;
      runtime_execute: boolean;
    }>(`
      SELECT pg_get_functiondef('public.rinovyx_get_buyer_seller_contact(bytea)'::regprocedure) AS definition,
             EXISTS (
               SELECT 1 FROM pg_proc p
               CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
               WHERE p.oid = 'public.rinovyx_get_buyer_seller_contact(bytea)'::regprocedure
                 AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
             ) AS public_execute,
             has_function_privilege('infinyx_app', 'public.rinovyx_get_buyer_seller_contact(bytea)', 'EXECUTE') AS runtime_execute
    `);
    expect(sellerContact.rows[0]!.definition).toMatch(/event_type = 'deposit_verified'/iu);
    expect(sellerContact.rows[0]!.definition).toMatch(/expires_at\s*<=\s*clock_timestamp\(\)/iu);
    expect(sellerContact.rows[0]!.definition).toMatch(/business_delivery_address_ciphertext/iu);
    expect(sellerContact.rows[0]!.public_execute).toBe(false);
    expect(sellerContact.rows[0]!.runtime_execute).toBe(true);
  });


  it("preserves historical buyer receipt evidence tables but revokes all V1 runtime access", async () => {
    const result = await adminPool.query<{
      evidence_rls: boolean; evidence_forced: boolean; history_rls: boolean; history_forced: boolean;
      evidence_select: boolean; evidence_insert: boolean; history_select: boolean; history_insert: boolean;
      function_definition: string; public_execute: boolean; runtime_execute: boolean;
      retrieval_definition: string; retrieval_public_execute: boolean; retrieval_runtime_execute: boolean;
    }>(`
      SELECT evidence.relrowsecurity AS evidence_rls,
             evidence.relforcerowsecurity AS evidence_forced,
             history.relrowsecurity AS history_rls,
             history.relforcerowsecurity AS history_forced,
             has_table_privilege('infinyx_app', evidence.oid, 'SELECT') AS evidence_select,
             has_table_privilege('infinyx_app', evidence.oid, 'INSERT') AS evidence_insert,
             has_table_privilege('infinyx_app', history.oid, 'SELECT') AS history_select,
             has_table_privilege('infinyx_app', history.oid, 'INSERT') AS history_insert,
             pg_get_functiondef('public.rinovyx_record_buyer_receipt_evidence(bytea,text,text,bigint,bytea)'::regprocedure) AS function_definition,
             EXISTS (
               SELECT 1 FROM pg_proc p
               CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
               WHERE p.oid = 'public.rinovyx_record_buyer_receipt_evidence(bytea,text,text,bigint,bytea)'::regprocedure
                 AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
             ) AS public_execute,
             has_function_privilege('infinyx_app', 'public.rinovyx_record_buyer_receipt_evidence(bytea,text,text,bigint,bytea)', 'EXECUTE') AS runtime_execute,
             pg_get_functiondef('public.rinovyx_get_buyer_receipt_evidence(bytea,uuid)'::regprocedure) AS retrieval_definition,
             EXISTS (
               SELECT 1 FROM pg_proc p
               CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
               WHERE p.oid = 'public.rinovyx_get_buyer_receipt_evidence(bytea,uuid)'::regprocedure
                 AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
             ) AS retrieval_public_execute,
             has_function_privilege('infinyx_app', 'public.rinovyx_get_buyer_receipt_evidence(bytea,uuid)', 'EXECUTE') AS retrieval_runtime_execute
        FROM pg_class evidence
        CROSS JOIN pg_class history
       WHERE evidence.oid = 'public.rinovyx_private_buyer_receipt_evidence'::regclass
         AND history.oid = 'public.rinovyx_private_buyer_receipt_evidence_history'::regclass
    `);
    expect(result.rows).toHaveLength(1);
    const row = result.rows[0]!;
    expect(row.evidence_rls).toBe(true);
    expect(row.evidence_forced).toBe(true);
    expect(row.history_rls).toBe(true);
    expect(row.history_forced).toBe(true);
    expect(row.evidence_select).toBe(false);
    expect(row.evidence_insert).toBe(false);
    expect(row.history_select).toBe(false);
    expect(row.history_insert).toBe(false);
    expect(row.function_definition).toMatch(/confirmation\.token_hash\s*=\s*requested_token_hash/iu);
    expect(row.function_definition).toMatch(/confirmation\.expires_at\s*>/iu);
    expect(row.function_definition).toMatch(/orders\.status\s+IN\s*\('confirmed',\s*'fulfilled'\)/iu);
    expect(row.function_definition).toMatch(/buyer-receipts\//iu);
    expect(row.function_definition).toMatch(/octet_length\(requested_sha256\)\s*<>\s*32/iu);
    expect(row.public_execute).toBe(false);
    expect(row.runtime_execute).toBe(false);
    expect(row.retrieval_definition).toMatch(/confirmation\.token_hash\s*=\s*requested_token_hash/iu);
    expect(row.retrieval_definition).toMatch(/confirmation\.expires_at\s*>/iu);
    expect(row.retrieval_definition).toMatch(/evidence\.evidence_id\s*=\s*requested_evidence_id/iu);
    expect(row.retrieval_definition).toMatch(/rinovyx_private_buyer_receipt_evidence_history/iu);
    expect(row.retrieval_public_execute).toBe(false);
    expect(row.retrieval_runtime_execute).toBe(false);
  });


  it("restricts buyer order-case SECURITY DEFINER functions to the application runtime role", async () => {
    const result = await adminPool.query(`
      SELECT
        EXISTS (
          SELECT 1 FROM pg_proc p
          CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
          WHERE p.oid = 'public.rinovyx_submit_buyer_order_case(bytea,text,text)'::regprocedure
            AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
        ) AS submit_public_execute,
        has_function_privilege('infinyx_app', 'public.rinovyx_submit_buyer_order_case(bytea,text,text)', 'EXECUTE') AS submit_runtime_execute,
        EXISTS (
          SELECT 1 FROM pg_proc p
          CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
          WHERE p.oid = 'public.rinovyx_get_buyer_order_cases(bytea)'::regprocedure
            AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
        ) AS get_public_execute,
        has_function_privilege('infinyx_app', 'public.rinovyx_get_buyer_order_cases(bytea)', 'EXECUTE') AS get_runtime_execute,
        EXISTS (
          SELECT 1 FROM pg_proc p
          CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
          WHERE p.oid = 'public.rinovyx_buyer_respond_to_order_case(bytea,uuid,text)'::regprocedure
            AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
        ) AS respond_public_execute,
        has_function_privilege('infinyx_app', 'public.rinovyx_buyer_respond_to_order_case(bytea,uuid,text)', 'EXECUTE') AS respond_runtime_execute
    `);
    expect(result.rows).toEqual([{
      submit_public_execute: false,
      submit_runtime_execute: true,
      get_public_execute: false,
      get_runtime_execute: true,
      respond_public_execute: false,
      respond_runtime_execute: true
    }]);
  });
});