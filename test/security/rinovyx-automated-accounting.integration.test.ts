import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX automated double-entry accounting", () => {
  let admin: Pool;
  let app: Pool;
  let role: string;

  beforeAll(async () => {
    admin = new Pool({ connectionString: databaseUrl, ssl: false });
    role = `rinovyx_accounting_test_${randomUUID().replaceAll("-", "")}`;
    const password = randomBytes(32).toString("hex");
    await admin.query(
      `CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`
    );
    await admin.query("GRANT USAGE ON SCHEMA public TO " + role);
    await admin.query("GRANT infinyx_app TO " + role);

    const appUrl = new URL(databaseUrl!);
    appUrl.username = role;
    appUrl.password = password;
    app = new Pool({ connectionString: appUrl.toString(), ssl: false });
  }, 30_000);

  afterAll(async () => {
    await app?.end();
    if (admin) {
      if (role) {
        await admin.query("REVOKE infinyx_app FROM " + role);
        await admin.query("DROP OWNED BY " + role);
        await admin.query("DROP ROLE " + role);
      }
      await admin.end();
    }
  });

  it("forces tenant isolation and denies direct application writes to journal evidence", async () => {
    const tables = [
      "rinovyx_financial_accounts",
      "rinovyx_financial_journal_batches",
      "rinovyx_financial_journal_lines",
      "rinovyx_financial_settlement_holds",
      "rinovyx_financial_settlement_hold_events",
      "rinovyx_financial_outbox"
    ];
    const result = await admin.query<{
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
              has_table_privilege($1, c.oid, 'SELECT') AS can_select,
              has_table_privilege($1, c.oid, 'INSERT') AS can_insert,
              has_table_privilege($1, c.oid, 'UPDATE') AS can_update,
              has_table_privilege($1, c.oid, 'DELETE') AS can_delete
         FROM pg_class c
        WHERE c.relnamespace = 'public'::regnamespace
          AND c.relname = ANY($2::text[])
        ORDER BY c.relname`,
      [role, tables]
    );

    expect(result.rows).toHaveLength(tables.length);
    for (const row of result.rows) {
      expect(row).toMatchObject({
        rls_enabled: true,
        rls_forced: true,
        can_select: true,
        can_insert: false,
        can_delete: false
      });
      expect(row.can_update).toBe(false);
    }
  });

  it("keeps cross-tenant recovery scans and journal internals private from the app role", async () => {
    const functions = await admin.query<{
      proname: string;
      security_definer: boolean;
      can_execute: boolean;
    }>(
      `SELECT p.proname,
              p.prosecdef AS security_definer,
              has_function_privilege($1, p.oid, 'EXECUTE') AS can_execute
         FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname IN (
            'rinovyx_try_settle_commission',
            'rinovyx_process_pending_commission_settlements',
            'rinovyx_release_financial_settlement_hold',
            'rinovyx_post_financial_batch',
            'rinovyx_post_deposit_ledger_accounting'
          )
        ORDER BY p.proname`,
      [role]
    );
    expect(functions.rows).toEqual([
      { proname: "rinovyx_post_deposit_ledger_accounting", security_definer: true, can_execute: false },
      { proname: "rinovyx_post_financial_batch", security_definer: true, can_execute: false },
      { proname: "rinovyx_process_pending_commission_settlements", security_definer: true, can_execute: false },
      { proname: "rinovyx_release_financial_settlement_hold", security_definer: true, can_execute: false },
      { proname: "rinovyx_try_settle_commission", security_definer: true, can_execute: false }
    ]);

    const workerRole = await admin.query<{
      rolcanlogin: boolean;
      rolsuper: boolean;
      rolbypassrls: boolean;
      worker_execute: boolean;
      hold_release_execute: boolean;
      schema_usage: boolean;
      app_is_member: boolean;
    }>(
      `SELECT worker.rolcanlogin, worker.rolsuper, worker.rolbypassrls,
              has_function_privilege('rinovyx_financial_worker',
                'public.rinovyx_process_pending_commission_settlements(integer)', 'EXECUTE') AS worker_execute,
              has_function_privilege('rinovyx_financial_worker',
                'public.rinovyx_release_financial_settlement_hold(text,uuid,text,text,text)', 'EXECUTE') AS hold_release_execute,
              has_schema_privilege('rinovyx_financial_worker', 'public', 'USAGE') AS schema_usage,
              pg_has_role($1, 'rinovyx_financial_worker', 'MEMBER') AS app_is_member
         FROM pg_catalog.pg_roles worker
        WHERE worker.rolname = 'rinovyx_financial_worker'`,
      [role]
    );
    expect(workerRole.rows).toEqual([{
      rolcanlogin: false,
      rolsuper: false,
      rolbypassrls: false,
      worker_execute: false,
      hold_release_execute: true,
      schema_usage: true,
      app_is_member: false
    }]);
  });

  it("posts balanced journal lines once for a tenant-scoped source operation", async () => {
    const tenantId = `accounting-${randomUUID()}`;
    const orderId = randomUUID();
    await admin.query(
      `INSERT INTO public.tenants
         (id, name, currency_code, currency_minor_unit_exponent)
       VALUES ($1, 'Accounting journal fixture', 'USD', 2)`,
      [tenantId]
    );
    await admin.query(
      `INSERT INTO public.orders
         (order_id, tenant_id, currency_code, currency_minor_unit_exponent,
          subtotal_minor_units, total_minor_units)
       VALUES ($1::uuid, $2, 'USD', 2, 0, 0)`,
      [orderId, tenantId]
    );

    const sourceEventId = randomUUID();
    const first = await admin.query<{ batch_id: string | null }>(
      `SELECT public.rinovyx_post_financial_batch(
         $1::text, $2::uuid, $3::uuid, 'deposit_received',
         'USD', 'rinovyx-flat-7-percent-eight-categories-v1',
         '1100', 'Bank and payment clearing', 'asset',
         '2100', 'Buyer deposit liability', 'liability', 700, NULL::uuid
       )::text AS batch_id`,
      [tenantId, orderId, sourceEventId]
    );
    expect(first.rows[0]?.batch_id).toMatch(/^[0-9a-f-]{36}$/i);

    const replay = await admin.query<{ batch_id: string | null }>(
      `SELECT public.rinovyx_post_financial_batch(
         $1::text, $2::uuid, $3::uuid, 'deposit_received',
         'USD', 'rinovyx-flat-7-percent-eight-categories-v1',
         '1100', 'Bank and payment clearing', 'asset',
         '2100', 'Buyer deposit liability', 'liability', 700, NULL::uuid
       )::text AS batch_id`,
      [tenantId, orderId, randomUUID()]
    );
    expect(replay.rows[0]?.batch_id).toBeNull();

    const lines = await admin.query<{
      side: string;
      total: string;
      line_count: number;
    }>(
      `SELECT side, sum(amount_minor_units)::text AS total,
              count(*)::integer AS line_count
         FROM public.rinovyx_financial_journal_lines
        WHERE tenant_id = $1 AND batch_id = $2::uuid
        GROUP BY side ORDER BY side`,
      [tenantId, first.rows[0]?.batch_id]
    );
    expect(lines.rows).toEqual([
      { side: "credit", total: "700", line_count: 1 },
      { side: "debit", total: "700", line_count: 1 }
    ]);
  });

  it("audits hold opening and releases before retrying eligible settlement", async () => {
    const tenantId = `accounting-hold-${randomUUID()}`;
    const orderId = randomUUID();
    const sourceRef = randomUUID();
    await admin.query(
      `INSERT INTO public.tenants
         (id, name, currency_code, currency_minor_unit_exponent)
       VALUES ($1, 'Accounting hold fixture', 'USD', 2)`,
      [tenantId]
    );
    await admin.query(
      `INSERT INTO public.orders
         (order_id, tenant_id, currency_code, currency_minor_unit_exponent,
          subtotal_minor_units, total_minor_units)
       VALUES ($1::uuid, $2, 'USD', 2, 0, 0)`,
      [orderId, tenantId]
    );
    await admin.query(
      `INSERT INTO public.rinovyx_financial_settlement_holds
         (tenant_id, order_id, hold_code, source_ref)
       VALUES ($1, $2::uuid, 'manual_review', $3)`,
      [tenantId, orderId, sourceRef]
    );

    const released = await admin.query<{ released: boolean }>(
      `SELECT public.rinovyx_release_financial_settlement_hold(
         $1::text, $2::uuid, 'manual_review', $3::text,
         'Reconciliation independently completed'
       ) AS released`,
      [tenantId, orderId, sourceRef]
    );
    expect(released.rows[0]?.released).toBe(true);

    const events = await admin.query<{ event_type: string; reason: string }>(
      `SELECT event_type, reason
         FROM public.rinovyx_financial_settlement_hold_events
        WHERE tenant_id = $1 AND order_id = $2::uuid
        ORDER BY created_at, event_type`,
      [tenantId, orderId]
    );
    expect(events.rows).toEqual([
      { event_type: "opened", reason: "manual_review" },
      { event_type: "released", reason: "Reconciliation independently completed" }
    ]);
  });

  it("keeps every committed journal batch balanced per currency", async () => {
    const result = await admin.query<{
      batch_id: string;
      debit_total: string;
      credit_total: string;
      line_count: number;
    }>(
      `SELECT batch.batch_id::text,
              COALESCE(sum(line.amount_minor_units) FILTER (WHERE line.side = 'debit'), 0)::text AS debit_total,
              COALESCE(sum(line.amount_minor_units) FILTER (WHERE line.side = 'credit'), 0)::text AS credit_total,
              count(line.line_id)::integer AS line_count
         FROM public.rinovyx_financial_journal_batches batch
         LEFT JOIN public.rinovyx_financial_journal_lines line
           ON line.tenant_id = batch.tenant_id
          AND line.batch_id = batch.batch_id
          AND line.currency_code = batch.currency_code
        GROUP BY batch.batch_id
       HAVING count(line.line_id) < 2
           OR COALESCE(sum(line.amount_minor_units) FILTER (WHERE line.side = 'debit'), 0)
              <> COALESCE(sum(line.amount_minor_units) FILTER (WHERE line.side = 'credit'), 0)`
    );
    expect(result.rows).toEqual([]);
  });

  it("serializes accounting from the persisted delivery state and preserves the 7/93 custody boundary", async () => {
    const settlement = await admin.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.rinovyx_try_settle_commission(text, uuid)'::regprocedure) AS definition"
    );
    const sql = settlement.rows[0]?.definition.replace(/\s+/gu, " ").toLowerCase() ?? "";
    expect(sql).toContain("for update");
    expect(sql).toContain("workflow_row.state not in ('buyer_confirmed','auto_confirmed')");
    expect(sql).toContain("workflow_row.deadline_at > clock_timestamp()");
    expect(sql).toContain("event_type = 'buyer_receipt_confirmed'");
    expect(sql).toContain("event_type = 'deposit_verified'");
    expect(sql).toContain("event_type = 'delivered'");
    expect(sql).toContain("event_type = 'seller_accepted'");
    expect(sql).toContain("rinovyx_financial_settlement_holds");
    expect(sql).toContain("commission_settlement");
    expect(sql).toContain("'platform_share_recognized'");
    expect(sql).toContain("'platform-share-recognized:' || requested_order::text");
    expect(sql).toContain("source_operation = 'commission_settlement'");
    expect(sql).not.toContain("seller_remaining_minor_units");

    const trigger = await admin.query<{ trigger_exists: boolean; definition: string }>(
      `SELECT EXISTS (
         SELECT 1 FROM pg_trigger
          WHERE tgrelid = 'public.rinovyx_delivery_confirmation_workflows'::regclass
            AND tgname = 'rinovyx_delivery_commission_settlement'
            AND NOT tgisinternal
       ) AS trigger_exists,
       pg_get_functiondef('public.rinovyx_try_settle_commission(text,uuid)'::regprocedure) AS definition`
    );
    expect(trigger.rows[0]?.trigger_exists).toBe(false);
    expect(trigger.rows[0]?.definition.replace(/\\s+/gu, " ").toLowerCase()).toContain("return false");

    const holdTriggers = await admin.query<{ tgname: string; table_name: string }>(
      `SELECT tgname, tgrelid::regclass::text AS table_name
         FROM pg_trigger
        WHERE NOT tgisinternal
          AND tgname IN (
            'rinovyx_financial_hold_opened_audit',
            'rinovyx_financial_hold_released_audit',
            'rinovyx_financial_hold_events_immutable'
          )
        ORDER BY tgname`
    );
    expect(holdTriggers.rows).toEqual([
      { tgname: "rinovyx_financial_hold_events_immutable", table_name: "rinovyx_financial_settlement_hold_events" },
      { tgname: "rinovyx_financial_hold_opened_audit", table_name: "rinovyx_financial_settlement_holds" },
      { tgname: "rinovyx_financial_hold_released_audit", table_name: "rinovyx_financial_settlement_holds" }
    ]);

    const holdRelease = await admin.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.rinovyx_release_financial_settlement_hold(text,uuid,text,text,text)'::regprocedure) AS definition"
    );
    const holdReleaseSql = holdRelease.rows[0]?.definition.replace(/\s+/gu, " ").toLowerCase() ?? "";
    expect(holdReleaseSql).toContain("for update");
    expect(holdReleaseSql).toContain("rinovyx_try_settle_commission");

    const journal = await admin.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.rinovyx_post_deposit_ledger_accounting()'::regprocedure) AS definition"
    );
    const journalSql = journal.rows[0]?.definition.replace(/\s+/gu, " ").toLowerCase() ?? "";
    expect(journalSql).toContain("deposit_received");
    expect(journalSql).toContain("reconciliation_exception");
    expect(journalSql).toContain("deposit_reconciliation");
    expect(journalSql).toContain("refund_obligation");
    expect(journalSql).toContain("commission_reversal");
    expect(journalSql).toContain("refund_completed");
    expect(journalSql).toContain("only supports a full deposit refund");

    const reversal = await admin.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.rinovyx_post_financial_batch(text,uuid,uuid,text,text,text,text,text,text,text,text,text,bigint,uuid)'::regprocedure) AS definition"
    );
    const reversalSql = reversal.rows[0]?.definition.replace(/\s+/gu, " ").toLowerCase() ?? "";
    expect(reversalSql).toContain("requested_operation = 'commission_reversal'");
    expect(reversalSql).toContain("requested_reversal_batch is distinct from original_settlement_batch");
    expect(reversalSql).toContain("reversal_of_batch_id");

    const reversalColumn = await admin.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'rinovyx_financial_journal_batches'
            AND column_name = 'reversal_of_batch_id'
       ) AS exists`
    );
    expect(reversalColumn.rows[0]?.exists).toBe(true);
  });
});
