import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX platform buyer wallet accounting", () => {
  let admin: Pool;
  beforeAll(async () => {
    admin = new Pool({ connectionString: databaseUrl, ssl: false });
  }, 30_000);
  afterAll(async () => { await admin?.end(); });

  async function asBuyer<T>(userId: string, work: (client: import("pg").PoolClient) => Promise<T>): Promise<T> {
    const client = await admin.connect();
    let open = false;
    try {
      await client.query("BEGIN"); open = true;
      await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
      const result = await work(client);
      await client.query("COMMIT"); open = false;
      return result;
    } catch (error) {
      if (open) await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }

  it("claims a public order once using its exact order-specific bearer credential", async () => {
    const buyerId = randomUUID();
    const otherBuyerId = randomUUID();
    const tenantId = `wallet-claim-${randomUUID()}`;
    const orderId = randomUUID();
    const confirmationId = randomUUID();
    const token = randomBytesHex();
    const tokenHash = createHash("sha256").update(token, "utf8").digest();
    await admin.query("INSERT INTO public.users(id) VALUES ($1::uuid), ($2::uuid)", [buyerId, otherBuyerId]);
    await admin.query("INSERT INTO public.tenants(id,name) VALUES ($1,$2)", [tenantId, "Wallet claim fixture"]);
    await admin.query(
      `INSERT INTO public.orders(order_id,tenant_id,currency_code,currency_minor_unit_exponent,subtotal_minor_units,total_minor_units)
       VALUES ($1::uuid,$2,'IRR',0,0,0)`, [orderId, tenantId]
    );
    await admin.query(
      `INSERT INTO public.rinovyx_public_order_receipt_confirmations
         (confirmation_id,tenant_id,order_id,token_hash,expires_at)
       VALUES ($1::uuid,$2,$3::uuid,$4,clock_timestamp()+interval '1 day')`,
      [confirmationId, tenantId, orderId, tokenHash]
    );

    const claim = (userId: string) => asBuyer(userId, async client => {
      const result = await client.query<{ result: { kind: string } }>(
        "SELECT public.rinovyx_claim_public_order_for_buyer($1::uuid,$2::bytea) AS result",
        [orderId, tokenHash]
      );
      return result.rows[0]!.result.kind;
    });
    expect(await claim(buyerId)).toBe("claimed");
    expect(await claim(buyerId)).toBe("already_claimed");
    expect(await claim(otherBuyerId)).toBe("already_claimed");
    const owner = await admin.query<{ buyer_user_id: string; confirmation_id: string }>(
      `SELECT buyer_user_id::text,confirmation_id::text
         FROM public.rinovyx_buyer_order_account_links
        WHERE tenant_id=$1 AND order_id=$2::uuid`, [tenantId, orderId]
    );
    expect(owner.rows).toEqual([{ buyer_user_id: buyerId, confirmation_id: confirmationId }]);
  });

  it("posts balanced platform journals and enforces a mandatory matching ledger link", async () => {
    const buyerId = randomUUID();
    await admin.query("INSERT INTO public.users(id) VALUES ($1::uuid)", [buyerId]);
    await asBuyer(buyerId, async client => {
      await client.query("SELECT public.rinovyx_get_buyer_wallet_summary()");
      return true;
    });
    const entryId = randomUUID();
    const sourceReference = `fee-remedy:${randomUUID()}`;
    const idempotencyKey = `wallet-grant:${randomUUID()}`;
    const policyVersion = "buyer-fee-credit-v1";
    const grantClient = await admin.connect();
    let grantOpen = false;
    let batchId = "";
    try {
      await grantClient.query("BEGIN"); grantOpen = true;
      const posted = await grantClient.query<{ batch_id: string }>(
        `SELECT public.rinovyx_post_platform_wallet_journal(
           $1::uuid,'credit_grant',$2,$3,70000,$4)::text AS batch_id`,
        [entryId, sourceReference, idempotencyKey, policyVersion]
      );
      batchId = posted.rows[0]!.batch_id;
      await grantClient.query(
        `INSERT INTO public.rinovyx_buyer_wallet_ledger_entries(
           entry_id,buyer_user_id,entry_type,amount_minor_units,currency_code,
           currency_minor_unit_exponent,source_type,source_reference,idempotency_key,
           policy_version,journal_batch_id)
         VALUES ($1::uuid,$2::uuid,'credit_granted',70000,'IRR',0,
           'platform_fee_refund',$3,$4,$5,$6::uuid)`,
        [entryId, buyerId, sourceReference, idempotencyKey, policyVersion, batchId]
      );
      await grantClient.query("COMMIT"); grantOpen = false;
    } catch (error) {
      if (grantOpen) await grantClient.query("ROLLBACK");
      throw error;
    } finally { grantClient.release(); }

    const replay = await admin.query<{ batch_id: string }>(
      `SELECT public.rinovyx_post_platform_wallet_journal(
         $1::uuid,'credit_grant',$2,$3,70000,$4)::text AS batch_id`,
      [entryId, sourceReference, idempotencyKey, policyVersion]
    );
    expect(replay.rows[0]?.batch_id).toBe(batchId);
    await expect(admin.query(
      `SELECT public.rinovyx_post_platform_wallet_journal(
         $1::uuid,'credit_grant',$2,$3,70001,$4)`,
      [entryId, sourceReference, idempotencyKey, policyVersion]
    )).rejects.toThrow(/idempotency conflict/iu);

    const redemptionEvent = randomUUID();
    const redemptionSource = `wallet-redemption:${randomUUID()}`;
    const redemptionKey = `wallet-redeem:${randomUUID()}`;
    const redemptionClient = await admin.connect();
    let redemptionOpen = false;
    let redemptionBatchId = "";
    try {
      await redemptionClient.query("BEGIN"); redemptionOpen = true;
      const redemptionBatch = await redemptionClient.query<{ batch_id: string }>(
        `SELECT public.rinovyx_post_platform_wallet_journal(
           $1::uuid,'credit_redeem',$2,$3,5000,$4)::text AS batch_id`,
        [redemptionEvent, redemptionSource, redemptionKey, policyVersion]
      );
      redemptionBatchId = redemptionBatch.rows[0]!.batch_id;
      await redemptionClient.query(
        `INSERT INTO public.rinovyx_buyer_wallet_ledger_entries(
           entry_id,buyer_user_id,entry_type,amount_minor_units,currency_code,
           currency_minor_unit_exponent,source_type,source_reference,idempotency_key,
           policy_version,journal_batch_id)
         VALUES ($1::uuid,$2::uuid,'credit_redeemed',5000,'IRR',0,
           'wallet_redemption',$3,$4,$5,$6::uuid)`,
        [redemptionEvent, buyerId, redemptionSource, redemptionKey, policyVersion, redemptionBatchId]
      );
      await redemptionClient.query("COMMIT"); redemptionOpen = false;
    } catch (error) {
      if (redemptionOpen) await redemptionClient.query("ROLLBACK");
      throw error;
    } finally { redemptionClient.release(); }

    const redemptionLines = await admin.query<{ account_code: string; side: string; amount: string }>(
      `SELECT account_code,side,amount_minor_units::text AS amount
         FROM public.rinovyx_platform_wallet_journal_lines
        WHERE batch_id=$1::uuid ORDER BY side,account_code`,
      [redemptionBatchId]
    );
    expect(redemptionLines.rows).toEqual([
      { account_code: "PLATFORM_FEE_REVENUE", side: "credit", amount: "5000" },
      { account_code: "BUYER_WALLET_CREDIT_LIABILITY", side: "debit", amount: "5000" }
    ]);

    const secondEvent = randomUUID();
    const secondSource = `mismatch:${randomUUID()}`;
    const secondKey = `wallet-grant:${randomUUID()}`;
    const mismatchClient = await admin.connect();
    try {
      await mismatchClient.query("BEGIN");
      const secondBatch = await mismatchClient.query<{ batch_id: string }>(
        `SELECT public.rinovyx_post_platform_wallet_journal(
           $1::uuid,'credit_grant',$2,$3,9000,$4)::text AS batch_id`,
        [secondEvent, secondSource, secondKey, policyVersion]
      );
      await expect(mismatchClient.query(
        `INSERT INTO public.rinovyx_buyer_wallet_ledger_entries(
           entry_id,buyer_user_id,entry_type,amount_minor_units,currency_code,
           currency_minor_unit_exponent,source_type,source_reference,idempotency_key,
           policy_version,journal_batch_id)
         VALUES ($1::uuid,$2::uuid,'credit_granted',9000,'IRR',0,
           'platform_fee_refund',$3,$4,$5,$6::uuid)`,
        [randomUUID(), buyerId, secondSource, secondKey, policyVersion, secondBatch.rows[0]!.batch_id]
      )).rejects.toThrow(/matching platform journal batch/iu);
      await mismatchClient.query("ROLLBACK");
    } finally { mismatchClient.release(); }

    const summary = await asBuyer(buyerId, async client => {
      const result = await client.query<{ wallet: {
        totalGrantedMinorUnits: string; totalRedeemedMinorUnits: string; availableMinorUnits: string
      } }>("SELECT public.rinovyx_get_buyer_wallet_summary() AS wallet");
      return result.rows[0]!.wallet;
    });
    expect(summary.totalGrantedMinorUnits).toBe("70000");
    expect(summary.totalRedeemedMinorUnits).toBe("5000");
    expect(summary.availableMinorUnits).toBe("65000");
    const lines = await admin.query<{ side: string; total: string; count: number }>(
      `SELECT side,sum(amount_minor_units)::text AS total,count(*)::integer AS count
         FROM public.rinovyx_platform_wallet_journal_lines
        WHERE batch_id=$1::uuid GROUP BY side ORDER BY side`, [batchId]
    );
    expect(lines.rows).toEqual([
      { side: "credit", total: "70000", count: 1 },
      { side: "debit", total: "70000", count: 1 }
    ]);
    await expect(admin.query(
      `INSERT INTO public.rinovyx_platform_wallet_journal_lines(
         batch_id,account_code,side,amount_minor_units,currency_code
       ) VALUES ($1::uuid,'PLATFORM_FEE_REVENUE','credit',1,'IRR')`,
      [batchId]
    )).rejects.toThrow(/must balance in IRR/iu);
  });

  it("releases expired reservations only through the isolated financial worker and records one immutable event", async () => {
    const buyerId = randomUUID();
    const reservationId = randomUUID();
    const orderId = randomUUID();
    await admin.query("INSERT INTO public.users(id) VALUES ($1::uuid)", [buyerId]);
    await asBuyer(buyerId, async client => {
      await client.query("SELECT public.rinovyx_get_buyer_wallet_summary()");
      return true;
    });

    await admin.query(
      `INSERT INTO public.rinovyx_buyer_wallet_reservations(
         reservation_id,buyer_user_id,order_id,amount_minor_units,fee_quote_minor_units,
         currency_code,currency_minor_unit_exponent,quote_digest,status,idempotency_key,
         created_at,expires_at
       ) VALUES (
         $1::uuid,$2::uuid,$3::uuid,5000,7000,'IRR',0,$4,'reserved',$5,
         clock_timestamp()-interval '30 minutes',clock_timestamp()-interval '15 minutes'
       )`,
      [reservationId, buyerId, orderId, Buffer.from("a".repeat(64), "hex"),
        `wallet-expiry-fixture:${randomUUID()}`]
    );

    const processBatch = async (): Promise<number> => {
      const client = await admin.connect();
      let open = false;
      try {
        await client.query("BEGIN"); open = true;
        await client.query("SET LOCAL ROLE rinovyx_financial_worker");
        const result = await client.query<{ processed: number }>(
          "SELECT public.rinovyx_release_expired_buyer_wallet_reservations(10) AS processed"
        );
        await client.query("COMMIT"); open = false;
        return result.rows[0]!.processed;
      } catch (error) {
        if (open) await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    };

    expect(await processBatch()).toBe(1);
    expect(await processBatch()).toBe(0);

    const reservation = await admin.query<{
      status: string; resolved_at: Date | null; expires_at: Date;
    }>(
      `SELECT status,resolved_at,expires_at
         FROM public.rinovyx_buyer_wallet_reservations
        WHERE reservation_id=$1::uuid`, [reservationId]
    );
    expect(reservation.rows).toHaveLength(1);
    expect(reservation.rows[0]?.status).toBe("released");
    expect(reservation.rows[0]?.resolved_at).not.toBeNull();

    const events = await admin.query<{
      event_type: string; amount_minor_units: string; idempotency_key: string;
    }>(
      `SELECT event_type,amount_minor_units::text,idempotency_key
         FROM public.rinovyx_buyer_wallet_reservation_events
        WHERE reservation_id=$1::uuid`, [reservationId]
    );
    expect(events.rows).toEqual([{
      event_type: "released",
      amount_minor_units: "5000",
      idempotency_key: `wallet-reservation-expiry:${reservationId}`
    }]);

    const summary = await asBuyer(buyerId, async client => {
      const result = await client.query<{ wallet: { reservedMinorUnits: string; availableMinorUnits: string; walletVersion: number } }>(
        "SELECT public.rinovyx_get_buyer_wallet_summary() AS wallet"
      );
      return result.rows[0]!.wallet;
    });
    expect(summary).toMatchObject({ reservedMinorUnits: "0", availableMinorUnits: "0", walletVersion: 1 });

    const privileges = await admin.query<{
      app_can_execute: boolean; worker_can_execute: boolean;
    }>(
      `SELECT
         has_function_privilege('infinyx_app','public.rinovyx_release_expired_buyer_wallet_reservations(integer)','EXECUTE') AS app_can_execute,
         has_function_privilege('rinovyx_financial_worker','public.rinovyx_release_expired_buyer_wallet_reservations(integer)','EXECUTE') AS worker_can_execute`
    );
    expect(privileges.rows).toEqual([{ app_can_execute: false, worker_can_execute: true }]);
  });

  it("exposes only the read-only buyer fee quote function, not wallet tables or posting internals", async () => {
    const privileges = await admin.query<{
      app_can_quote: boolean;
      quote_acl: string[] | null;
      app_can_read_wallet: boolean;
      app_can_read_order_claims: boolean;
      quote_is_security_definer: boolean;
      quote_search_path: string[] | null;
    }>(
      `SELECT
         has_function_privilege('infinyx_app','public.rinovyx_get_buyer_fee_checkout_quote(uuid)','EXECUTE') AS app_can_quote,
         procedure.proacl::text[] AS quote_acl,
         has_table_privilege('infinyx_app','public.rinovyx_buyer_wallets','SELECT') AS app_can_read_wallet,
         has_table_privilege('infinyx_app','public.rinovyx_buyer_order_account_links','SELECT') AS app_can_read_order_claims,
         procedure.prosecdef AS quote_is_security_definer,
         procedure.proconfig AS quote_search_path
       FROM pg_catalog.pg_proc procedure
       JOIN pg_catalog.pg_namespace namespace ON namespace.oid=procedure.pronamespace
       WHERE namespace.nspname='public'
         AND procedure.proname='rinovyx_get_buyer_fee_checkout_quote'
         AND pg_catalog.pg_get_function_identity_arguments(procedure.oid)='requested_order_id uuid'`
    );
    expect(privileges.rows).toHaveLength(1);
    expect(privileges.rows[0]).toMatchObject({
      app_can_quote: true,
      app_can_read_wallet: false,
      app_can_read_order_claims: false,
      quote_is_security_definer: true
    });
    expect(privileges.rows[0]?.quote_acl).not.toBeNull();
    expect(privileges.rows[0]?.quote_acl?.some(entry => entry.startsWith('=X/'))).toBe(false);
    expect(privileges.rows[0]?.quote_search_path).toContain("search_path=pg_catalog, public");
  });

  it("keeps wallet posting internals and ownership links private from the application role", async () => {
    const result = await admin.query<{
      can_claim: boolean; can_post: boolean; can_read_claims: boolean;
      can_read_journal: boolean; can_insert_wallet_ledger: boolean;
    }>(
      `SELECT
         has_function_privilege('infinyx_app','public.rinovyx_claim_public_order_for_buyer(uuid,bytea)','EXECUTE') AS can_claim,
         has_function_privilege('infinyx_app','public.rinovyx_post_platform_wallet_journal(uuid,text,text,text,bigint,text)','EXECUTE') AS can_post,
         has_table_privilege('infinyx_app','public.rinovyx_buyer_order_account_links','SELECT') AS can_read_claims,
         has_table_privilege('infinyx_app','public.rinovyx_platform_wallet_journal_batches','SELECT') AS can_read_journal,
         has_table_privilege('infinyx_app','public.rinovyx_buyer_wallet_ledger_entries','INSERT') AS can_insert_wallet_ledger`
    );
    expect(result.rows).toEqual([{
      can_claim: true, can_post: false, can_read_claims: false,
      can_read_journal: false, can_insert_wallet_ledger: false
    }]);
  });
  it("limits the fee checkout executor to internal fee and wallet reservation columns", async () => {
    const result = await admin.query<{
      app_can_create: boolean;
      app_can_expire: boolean;
      app_can_read_checkout: boolean;
      app_can_read_wallet: boolean;
      executor_can_read_wallet_table: boolean;
      executor_can_read_bank_table: boolean;
      executor_can_read_wallet_status: boolean;
      executor_can_read_bank_transaction: boolean;
      executor_can_read_reservation_id: boolean;
      worker_can_expire: boolean;
      function_owner: string;
      function_is_security_definer: boolean;
    }>(
      `SELECT
         has_function_privilege('infinyx_app','public.rinovyx_create_buyer_fee_checkout(uuid,bigint,bytea,text)','EXECUTE') AS app_can_create,
         has_function_privilege('infinyx_app','public.rinovyx_expire_buyer_fee_checkouts(integer)','EXECUTE') AS app_can_expire,
         has_table_privilege('infinyx_app','public.rinovyx_buyer_fee_checkouts','SELECT') AS app_can_read_checkout,
         has_table_privilege('infinyx_app','public.rinovyx_buyer_wallets','SELECT') AS app_can_read_wallet,
         has_table_privilege('infinyx_rinovyx_fee_checkout_executor','public.rinovyx_buyer_wallets','SELECT') AS executor_can_read_wallet_table,
         has_table_privilege('infinyx_rinovyx_fee_checkout_executor','public.rinovyx_deposit_ledger_events','SELECT') AS executor_can_read_bank_table,
         has_column_privilege('infinyx_rinovyx_fee_checkout_executor','public.rinovyx_buyer_wallets','status','SELECT') AS executor_can_read_wallet_status,
         has_column_privilege('infinyx_rinovyx_fee_checkout_executor','public.rinovyx_deposit_ledger_events','bank_transaction_id','SELECT') AS executor_can_read_bank_transaction,
         has_column_privilege('infinyx_rinovyx_fee_checkout_executor','public.rinovyx_buyer_wallet_reservations','reservation_id','SELECT') AS executor_can_read_reservation_id,
         has_function_privilege('rinovyx_financial_worker','public.rinovyx_expire_buyer_fee_checkouts(integer)','EXECUTE') AS worker_can_expire,
         pg_catalog.pg_get_userbyid(procedure.proowner) AS function_owner,
         procedure.prosecdef AS function_is_security_definer
       FROM pg_catalog.pg_proc procedure
       JOIN pg_catalog.pg_namespace namespace ON namespace.oid=procedure.pronamespace
       WHERE namespace.nspname='public'
         AND procedure.proname='rinovyx_create_buyer_fee_checkout'
         AND pg_catalog.pg_get_function_identity_arguments(procedure.oid) =
           'requested_order_id uuid, requested_wallet_credit bigint, requested_quote_digest bytea, requested_idempotency_key text'`
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      app_can_create: false,
      app_can_expire: false,
      app_can_read_checkout: false,
      app_can_read_wallet: false,
      executor_can_read_wallet_table: false,
      executor_can_read_bank_table: false,
      executor_can_read_wallet_status: true,
      executor_can_read_bank_transaction: false,
      executor_can_read_reservation_id: true,
      worker_can_expire: true,
      function_owner: "infinyx_rinovyx_fee_checkout_executor",
      function_is_security_definer: true
    });
  });

  it("enforces the split-tender fee checkout RLS and keeps financial mutations closed to the application role", async () => {
    const tables = await admin.query<{
      table_name: string;
      rls_enabled: boolean;
      rls_forced: boolean;
      can_select: boolean;
      can_insert: boolean;
      can_update: boolean;
      can_delete: boolean;
    }>(
      `SELECT c.relname AS table_name,
              c.relrowsecurity AS rls_enabled,
              c.relforcerowsecurity AS rls_forced,
              has_table_privilege('infinyx_app', c.oid, 'SELECT') AS can_select,
              has_table_privilege('infinyx_app', c.oid, 'INSERT') AS can_insert,
              has_table_privilege('infinyx_app', c.oid, 'UPDATE') AS can_update,
              has_table_privilege('infinyx_app', c.oid, 'DELETE') AS can_delete
         FROM pg_catalog.pg_class c
        WHERE c.oid IN (
          'public.rinovyx_buyer_fee_checkouts'::regclass,
          'public.rinovyx_buyer_fee_checkout_events'::regclass,
          'public.rinovyx_buyer_fee_cash_declarations'::regclass,
          'public.rinovyx_buyer_fee_cash_declaration_events'::regclass,
          'public.rinovyx_platform_fee_cash_journal_batches'::regclass,
          'public.rinovyx_platform_fee_cash_journal_lines'::regclass
        )
        ORDER BY c.relname`
    );

    expect(tables.rows).toHaveLength(6);
    for (const table of tables.rows) {
      expect(table.rls_enabled, table.table_name).toBe(true);
      expect(table.rls_forced, table.table_name).toBe(true);
      expect(table.can_select, table.table_name).toBe(false);
      expect(table.can_insert, table.table_name).toBe(false);
      expect(table.can_update, table.table_name).toBe(false);
      expect(table.can_delete, table.table_name).toBe(false);
    }

    const functions = await admin.query<{
      create_checkout: boolean;
      declare_cash: boolean;
      review_cash: boolean;
      capture_checkout: boolean;
      order_gate_read: boolean;
      expire_checkout: boolean;
      flag_stale_cash: boolean;
    }>(
      `SELECT
         has_function_privilege(
           'infinyx_app',
           'public.rinovyx_create_buyer_fee_checkout(uuid,bigint,bytea,text)',
           'EXECUTE'
         ) AS create_checkout,
         has_function_privilege(
           'infinyx_app',
           'public.rinovyx_declare_buyer_fee_cash_remainder(uuid,text,text)',
           'EXECUTE'
         ) AS declare_cash,
         has_function_privilege(
           'infinyx_app',
           'public.platform_review_buyer_fee_cash_declaration(uuid,text,text)',
           'EXECUTE'
         ) AS review_cash,
         has_function_privilege(
           'infinyx_app',
           'public.rinovyx_capture_buyer_fee_checkout(uuid)',
           'EXECUTE'
         ) AS capture_checkout,
         has_function_privilege(
           'infinyx_app',
           'public.rinovyx_get_fee_checkout_order_gate(uuid)',
           'EXECUTE'
         ) AS order_gate_read,
         has_function_privilege(
           'infinyx_app',
           'public.rinovyx_expire_buyer_fee_checkouts(integer)',
           'EXECUTE'
         ) AS expire_checkout,
         has_function_privilege(
           'infinyx_app',
           'public.rinovyx_flag_stale_buyer_fee_cash_checkouts(integer)',
           'EXECUTE'
         ) AS flag_stale_cash`
    );
    expect(functions.rows).toEqual([{
      create_checkout: false,
      declare_cash: false,
      review_cash: false,
      capture_checkout: false,
      order_gate_read: true,
      expire_checkout: false,
      flag_stale_cash: false
    }]);

    const executor = await admin.query<{
      rolcanlogin: boolean;
      rolsuper: boolean;
      rolbypassrls: boolean;
    }>(
      `SELECT rolcanlogin,rolsuper,rolbypassrls
         FROM pg_catalog.pg_roles
        WHERE rolname='infinyx_rinovyx_fee_checkout_executor'`
    );
    expect(executor.rows).toEqual([{
      rolcanlogin: false,
      rolsuper: false,
      rolbypassrls: true
    }]);
  });

});

function randomBytesHex(): string {
  return createHash("sha256").update(randomUUID()).digest("hex");
}