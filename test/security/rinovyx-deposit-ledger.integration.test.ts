import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX deposit ledger PostgreSQL security boundary", () => {
  let admin: Pool;
  let app: Pool;
  let role: string;

  beforeAll(async () => {
    admin = new Pool({ connectionString: databaseUrl, ssl: false });
    role = `rinovyx_deposit_test_${randomUUID().replaceAll("-", "")}`;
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
        await admin.query(`REVOKE infinyx_app FROM ${role}`);
        await admin.query(`DROP OWNED BY ${role}`);
        await admin.query(`DROP ROLE ${role}`);
      }
      await admin.end();
    }
  });

  it("forces tenant RLS and keeps all deposit evidence writes behind trusted database functions", async () => {
    const tables = [
      "rinovyx_store_deposit_terms_acceptances",
      "rinovyx_deposit_order_snapshots",
      "rinovyx_deposit_order_item_snapshots",
      "rinovyx_deposit_payment_declarations",
      "rinovyx_deposit_ledger_events",
      "rinovyx_public_order_receipt_confirmations",
      "rinovyx_delivery_confirmation_workflows",
      "rinovyx_delivery_confirmation_events"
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
        can_update: false,
        can_delete: false
      });
      expect(row.can_insert).toBe(false);
    }
  });

  it("exposes the deposit order and quote functions to the app but keeps seller contract publication closed", async () => {
    const fn = await admin.query<{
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
            'rinovyx_submit_encrypted_deposit_order_intent',
            'rinovyx_submit_storefront_order_intent_with_attribution',
            'rinovyx_quote_public_storefront_deposit',
            'rinovyx_record_delivery_notice',
            'rinovyx_submit_buyer_delivery_response',
            'rinovyx_auto_confirm_expired_delivery_windows'
          )
        ORDER BY p.proname`,
      [role]
    );
    expect(fn.rows).toEqual([
      { proname: "rinovyx_auto_confirm_expired_delivery_windows", security_definer: true, can_execute: false },
      { proname: "rinovyx_quote_public_storefront_deposit", security_definer: true, can_execute: true },
      { proname: "rinovyx_record_delivery_notice", security_definer: true, can_execute: true },
      { proname: "rinovyx_submit_buyer_delivery_response", security_definer: true, can_execute: true },
      { proname: "rinovyx_submit_encrypted_deposit_order_intent", security_definer: true, can_execute: true },
      { proname: "rinovyx_submit_storefront_order_intent_with_attribution", security_definer: false, can_execute: true }
    ].sort((left, right) => left.proname.localeCompare(right.proname)));
    const helperPrivilege = await admin.query<{ can_execute: boolean }>(
      "SELECT has_function_privilege($1, 'public.rinovyx_calculate_deposit_minor_units(bigint,integer)', 'EXECUTE') AS can_execute",
      [role]
    );
    expect(helperPrivilege.rows[0]?.can_execute).toBe(false);

    const published = await admin.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM public.rinovyx_deposit_contract_versions WHERE contract_version = 'rinovyx-seller-deposit-v1'"
    );
    expect(published.rows[0]?.count).toBe("0");
  });

  it("keeps legacy direct-settlement order writers unavailable to the runtime app role", async () => {
    const legacy = await admin.query<{ signature: string; can_execute: boolean }>(
      `SELECT p.oid::regprocedure::text AS signature,
              has_function_privilege($1, p.oid, 'EXECUTE') AS can_execute
         FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname IN (
            'rinovyx_submit_direct_settlement_order_intent',
            'rinovyx_submit_encrypted_direct_settlement_order_intent'
          )
        ORDER BY signature`,
      [role]
    );
    expect(legacy.rows).toHaveLength(5);
    expect(legacy.rows.every(row => row.can_execute === false)).toBe(true);

    const active = await admin.query<{ deposit_writer: boolean; attributed_writer: boolean }>(
      `SELECT
         has_function_privilege($1,
           'public.rinovyx_submit_encrypted_deposit_order_intent(text,text,text,text,text,text,text,jsonb,text,text,text,boolean,text)',
           'EXECUTE') AS deposit_writer,
         has_function_privilege($1,
           'public.rinovyx_submit_storefront_order_intent_with_attribution(text,text,text,text,text,text,text,jsonb,text,text,text,boolean,text,text)',
           'EXECUTE') AS attributed_writer`,
      [role]
    );
    expect(active.rows[0]).toEqual({ deposit_writer: true, attributed_writer: true });
  });

  it("keeps 30-day attribution touch rows private to the trusted database path", async () => {
    const privileges = await admin.query<{
      can_select: boolean;
      can_insert: boolean;
      can_update: boolean;
      can_delete: boolean;
      can_issue_legacy_proof: boolean;
      can_issue_continuity_proof: boolean;
    }>(
      `SELECT
         has_table_privilege($1, 'public.rinovyx_storefront_attribution_touches', 'SELECT') AS can_select,
         has_table_privilege($1, 'public.rinovyx_storefront_attribution_touches', 'INSERT') AS can_insert,
         has_table_privilege($1, 'public.rinovyx_storefront_attribution_touches', 'UPDATE') AS can_update,
         has_table_privilege($1, 'public.rinovyx_storefront_attribution_touches', 'DELETE') AS can_delete,
         has_function_privilege($1, 'public.rinovyx_issue_storefront_attribution_proof(text,character varying,text)', 'EXECUTE') AS can_issue_legacy_proof,
         has_function_privilege($1, 'public.rinovyx_issue_storefront_attribution_proof_with_continuity(text,character varying,text,text)', 'EXECUTE') AS can_issue_continuity_proof`,
      [role]
    );
    expect(privileges.rows[0]).toEqual({
      can_select: false,
      can_insert: false,
      can_update: false,
      can_delete: false,
      can_issue_legacy_proof: false,
      can_issue_continuity_proof: true
    });
  });

  it("uses deterministic half-up integer arithmetic for deposit snapshots", async () => {
    const result = await admin.query<{ seven_percent: string; half_up: string }>(
      `SELECT public.rinovyx_calculate_deposit_minor_units(1000000, 700)::text AS seven_percent,
              public.rinovyx_calculate_deposit_minor_units(101, 5000)::text AS half_up`
    );
    expect(result.rows[0]).toEqual({ seven_percent: "70000", half_up: "51" });

    const allocation = await admin.query<{ first_line: string; second_line: string; total_deposit: string }>(
      `SELECT floor((7::numeric * 700 + 5000) / 10000)::bigint::text AS first_line,
              (floor((1000001::numeric * 700 + 5000) / 10000) -
               floor((7::numeric * 700 + 5000) / 10000))::bigint::text AS second_line,
              floor((1000001::numeric * 700 + 5000) / 10000)::bigint::text AS total_deposit`
    );
    expect(allocation.rows[0]).toEqual({ first_line: "0", second_line: "70000", total_deposit: "70000" });

    const aggregateGuard = await admin.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.validate_rinovyx_deposit_order_snapshot()'::regprocedure) AS definition"
    );
    const normalizedAggregateGuard = aggregateGuard.rows[0]?.definition.replace(/\s+/gu, " ").toLowerCase() ?? "";
    expect(normalizedAggregateGuard).toContain("new.product_total_minor_units::numeric * 700 + 5000");
    expect(normalizedAggregateGuard).toContain("item_rate.rate_bps <> 700");
    expect(normalizedAggregateGuard).toContain("with line_allocations as");
    expect(normalizedAggregateGuard).toContain("order by order_item.product_id");
    expect(normalizedAggregateGuard).toContain("previous_total");

    const quoteFunction = await admin.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.rinovyx_quote_public_storefront_deposit(text,jsonb)'::regprocedure) AS definition"
    );
    const normalizedQuoteFunction = quoteFunction.rows[0]?.definition.replace(/\s+/gu, " ").toLowerCase() ?? "";
    expect(normalizedQuoteFunction).toContain("floor((cumulative_product_total * 700 + 5000) / 10000)");
    expect(normalizedQuoteFunction).toContain("deposit_total < 1");

    const orderFunction = await admin.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.rinovyx_submit_encrypted_deposit_order_intent(text,text,text,text,text,text,text,jsonb,text,text,text,boolean,text)'::regprocedure) AS definition"
    );
    const normalizedOrderFunction = orderFunction.rows[0]?.definition.replace(/\s+/gu, " ").toLowerCase() ?? "";
    expect(normalizedOrderFunction).toContain("floor((cumulative_order_subtotal * 700 + 5000) / 10000)");
  });

  it("installs database guards for seller confirmation and duplicate commission on deposit orders", async () => {
    const result = await admin.query<{ tgname: string; table_name: string }>(
      `SELECT trigger_row.tgname,
              trigger_row.tgrelid::regclass::text AS table_name
         FROM pg_trigger trigger_row
        WHERE NOT trigger_row.tgisinternal
          AND trigger_row.tgname IN (
            'rinovyx_require_verified_deposit_before_confirmation',
            'rinovyx_reject_legacy_commission_for_deposit_order'
          )
        ORDER BY trigger_row.tgname`
    );
    expect(result.rows).toEqual([
      { tgname: "rinovyx_reject_legacy_commission_for_deposit_order", table_name: "rinovyx_commission_assessments" },
      { tgname: "rinovyx_require_verified_deposit_before_confirmation", table_name: "orders" }
    ]);

    const guard = await admin.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.require_verified_deposit_before_storefront_confirmation()'::regprocedure) AS definition"
    );
    const normalizedGuard = guard.rows[0]?.definition.replace(/\s+/gu, " ").toLowerCase() ?? "";
    // Seller rejection is terminal even if an earlier deposit_verified event exists.
    // Keep this explicit OR branch: NOT EXISTS here would accidentally make
    // rejected orders bypass the database-level confirmation guard.
    expect(normalizedGuard).toContain("exists ( select 1 from public.rinovyx_deposit_ledger_events rejected");
    expect(normalizedGuard).toContain("rejected.event_type = 'seller_rejected'");
    expect(normalizedGuard).toContain("or ( select event.event_type");
    expect(normalizedGuard).toContain("is distinct from 'deposit_verified'");

    const recognitionGuard = await admin.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.validate_rinovyx_deposit_ledger_event()'::regprocedure) AS definition"
    );
    const normalizedRecognitionGuard = recognitionGuard.rows[0]?.definition.replace(/\s+/gu, " ").toLowerCase() ?? "";
    const immediateRevenueGuard = normalizedRecognitionGuard
      .split("elsif new.event_type = 'platform_share_recognized' then")[1]
      ?.split("end if; return new;")[0] ?? "";
    expect(immediateRevenueGuard).toContain("event_type = 'deposit_verified'");
    expect(immediateRevenueGuard).toContain("new.amount_minor_units <> expected_amount");
    expect(immediateRevenueGuard).not.toContain("delivery_confirmation_workflows");
    expect(immediateRevenueGuard).not.toContain("buyer_receipt_confirmed");
    expect(immediateRevenueGuard).not.toContain("public.rinovyx_public_order_cases");
    const refundGuard = normalizedRecognitionGuard
      .split("elsif new.event_type = 'refund_initiated' then")[1]
      ?.split("elsif new.event_type = 'refund_completed' then")[0] ?? "";
    expect(refundGuard).toContain("event_type = 'platform_share_recognized'");
    expect(refundGuard).toContain("rinovyx_financial_journal_batches");
    expect(refundGuard).toContain("source_operation = 'commission_settlement'");
    expect(refundGuard).toContain("new.amount_minor_units <> expected_amount");
    expect(refundGuard).toContain("post-settlement refunds must reverse the full deposit and commission");
    expect(refundGuard).not.toContain("commission reversal workflow, which is not enabled");

    const buyerCaseFunction = await admin.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.rinovyx_submit_buyer_order_case(bytea,text,text)'::regprocedure) AS definition"
    );
    const normalizedBuyerCaseFunction = buyerCaseFunction.rows[0]?.definition.replace(/\s+/gu, " ").toLowerCase() ?? "";
    expect(normalizedBuyerCaseFunction).toContain("for share of confirmation, orders");
    expect(normalizedBuyerCaseFunction).toContain("insert into public.rinovyx_public_order_cases");
  });

  it("serializes concurrent seller delivery-notice replays before workflow insertion", async () => {
    const notice = await admin.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.rinovyx_record_delivery_notice(uuid,text)'::regprocedure) AS definition"
    );
    const normalized = notice.rows[0]?.definition.replace(/\s+/gu, " ").toLowerCase() ?? "";
    const orderRead = normalized.indexOf("from public.orders");
    const orderLock = normalized.indexOf("for update", orderRead);
    const replayCheck = normalized.indexOf("select event_type, order_id into existing_event", orderLock);
    const workflowInsert = normalized.indexOf("insert into public.rinovyx_delivery_confirmation_workflows", replayCheck);
    expect(orderRead).toBeGreaterThan(-1);
    expect(orderLock).toBeGreaterThan(orderRead);
    expect(replayCheck).toBeGreaterThan(orderLock);
    expect(workflowInsert).toBeGreaterThan(replayCheck);
    expect(normalized).toContain("'status','notice_already_recorded','replayed',true");
    expect(normalized).toContain("'noticeat',existing_workflow.notice_at");
    expect(normalized).toContain("'deadlineat',existing_workflow.deadline_at");
  });

  it("keeps delivery confirmation event history append-only", async () => {
    const triggers = await admin.query<{ tgname: string; table_name: string }>(
      `SELECT tgname, tgrelid::regclass::text AS table_name
         FROM pg_trigger
        WHERE NOT tgisinternal
          AND tgname IN (
            'rinovyx_delivery_confirmation_events_no_update_delete',
            'rinovyx_delivery_confirmation_events_no_truncate'
          )
        ORDER BY tgname`
    );
    expect(triggers.rows).toEqual([
      { tgname: "rinovyx_delivery_confirmation_events_no_truncate", table_name: "rinovyx_delivery_confirmation_events" },
      { tgname: "rinovyx_delivery_confirmation_events_no_update_delete", table_name: "rinovyx_delivery_confirmation_events" }
    ]);
  });

  it("recognizes platform share on verified deposit independently of delivery confirmation", async () => {
    const trigger = await admin.query<{ tgname: string; table_name: string }>(
      `SELECT tgname, tgrelid::regclass::text AS table_name
         FROM pg_trigger
        WHERE NOT tgisinternal
          AND tgname = 'rinovyx_delivery_confirmation_financial_gate'`
    );
    expect(trigger.rows).toEqual([{
      tgname: "rinovyx_delivery_confirmation_financial_gate",
      table_name: "rinovyx_deposit_ledger_events"
    }]);

    const financialGuard = await admin.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.guard_rinovyx_delivery_confirmation_financial_release()'::regprocedure) AS definition"
    );
    const normalizedFinancialGuard = financialGuard.rows[0]?.definition.replace(/\s+/gu, " ").toLowerCase() ?? "";
    expect(normalizedFinancialGuard).not.toContain("delivery_confirmation_workflows");
    expect(normalizedFinancialGuard).not.toContain("workflow_deadline");
    expect(normalizedFinancialGuard).not.toContain("raise exception");

    const deadlineWorker = await admin.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.rinovyx_auto_confirm_expired_delivery_windows(integer)'::regprocedure) AS definition"
    );
    const normalizedWorker = deadlineWorker.rows[0]?.definition.replace(/\s+/gu, " ").toLowerCase() ?? "";
    expect(normalizedWorker).toContain("for update of orders skip locked");
    expect(normalizedWorker).toContain("'auto_confirmed','system'");
    expect(normalizedWorker).not.toContain("'buyer_receipt_confirmed'");

    const ledgerGuard = await admin.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.validate_rinovyx_deposit_ledger_event()'::regprocedure) AS definition"
    );
    const normalizedLedgerGuard = ledgerGuard.rows[0]?.definition.replace(/\s+/gu, " ").toLowerCase() ?? "";
    const immediateLedgerGuard = normalizedLedgerGuard
      .split("elsif new.event_type = 'platform_share_recognized' then")[1]
      ?.split("end if; return new;")[0] ?? "";
    expect(immediateLedgerGuard).toContain("event_type = 'deposit_verified'");
    expect(immediateLedgerGuard).toContain("new.amount_minor_units <> expected_amount");
    expect(immediateLedgerGuard).not.toContain("workflow.state");
    expect(immediateLedgerGuard).not.toContain("deadline_at");

    const settlement = await admin.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.rinovyx_try_settle_commission(text,uuid)'::regprocedure) AS definition"
    );
    const normalizedSettlement = settlement.rows[0]?.definition.replace(/\s+/gu, " ").toLowerCase() ?? "";
    expect(normalizedSettlement).toContain("set_config('app.tenant_id', requested_tenant, true)");
    expect(normalizedSettlement).toContain("coalesce(previous_tenant_context, '')");
    expect(normalizedSettlement).toContain("for update");
    expect(normalizedSettlement).toContain("return exists");
    expect(normalizedSettlement).toContain("source_operation = 'commission_settlement'");
    expect(normalizedSettlement).not.toContain("deadline_at");
    expect(normalizedSettlement).not.toContain("insert into public.rinovyx_deposit_ledger_events");
    expect(normalizedSettlement).not.toContain("rinovyx_post_financial_batch");

    const buyerResponse = await admin.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.rinovyx_submit_buyer_delivery_response(bytea,text,text)'::regprocedure) AS definition"
    );
    const normalizedBuyerResponse = buyerResponse.rows[0]?.definition.replace(/\s+/gu, " ").toLowerCase() ?? "";
    expect(normalizedBuyerResponse).toContain("rinovyx_submit_buyer_order_case");
    expect(normalizedBuyerResponse).toContain("late_objection");
    expect(normalizedBuyerResponse).toContain("for update");
  });

  it("does not use a missing delivery workflow to defer already-received platform revenue", async () => {
    const guard = await admin.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.guard_rinovyx_delivery_confirmation_financial_release()'::regprocedure) AS definition"
    );
    const normalized = guard.rows[0]?.definition.replace(/\s+/gu, " ").toLowerCase() ?? "";
    expect(normalized).not.toContain("delivery_confirmation_workflows");
    expect(normalized).not.toContain("workflow_deadline");
    expect(normalized).not.toContain("raise exception");
  });

  it("installs the explicit buyer-confirmation credential and idempotent replay ordering", async () => {
    const buyerResponse = await admin.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.rinovyx_submit_buyer_delivery_response(bytea,text,text)'::regprocedure) AS definition"
    );
    const normalized = buyerResponse.rows[0]?.definition.replace(/\s+/gu, " ").toLowerCase() ?? "";
    const replay = normalized.indexOf("return jsonb_build_object('status',prior_event.status,'replayed',true)");
    const confirmedGuard = normalized.indexOf("if token_row.confirmed_at is not null then");
    const buyerBranch = normalized.indexOf("elsif next_state = 'buyer_confirmed' then");
    const credentialStamp = normalized.indexOf("set confirmed_at = now_at");
    const ledgerWrite = normalized.indexOf("insert into public.rinovyx_deposit_ledger_events", credentialStamp);
    expect(replay).toBeGreaterThan(-1);
    expect(confirmedGuard).toBeGreaterThan(replay);
    expect(buyerBranch).toBeGreaterThan(-1);
    expect(credentialStamp).toBeGreaterThan(buyerBranch);
    expect(ledgerWrite).toBeGreaterThan(credentialStamp);

    const worker = await admin.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.rinovyx_auto_confirm_expired_delivery_windows(integer)'::regprocedure) AS definition"
    );
    const normalizedWorker = worker.rows[0]?.definition.replace(/\s+/gu, " ").toLowerCase() ?? "";
    expect(normalizedWorker).not.toContain("set confirmed_at");
    expect(normalizedWorker).toContain("'auto_confirmed','system'");
  });

  it("exposes published contract text read-only and does not let the app publish terms", async () => {
    const result = await admin.query<{
      can_select: boolean;
      can_insert: boolean;
      can_update: boolean;
      can_delete: boolean;
    }>(
      `SELECT has_table_privilege($1, 'public.rinovyx_deposit_contract_versions', 'SELECT') AS can_select,
              has_table_privilege($1, 'public.rinovyx_deposit_contract_versions', 'INSERT') AS can_insert,
              has_table_privilege($1, 'public.rinovyx_deposit_contract_versions', 'UPDATE') AS can_update,
              has_table_privilege($1, 'public.rinovyx_deposit_contract_versions', 'DELETE') AS can_delete`,
      [role]
    );
    expect(result.rows[0]).toEqual({
      can_select: true,
      can_insert: false,
      can_update: false,
      can_delete: false
    });
  });

  it("installs database-enforced append-only and uniqueness guards", async () => {
    const result = await admin.query<{ indexname: string }>(
      `SELECT indexname
         FROM pg_indexes
        WHERE schemaname = 'public'
          AND indexname = ANY($1::text[])`,
      [[
        "rinovyx_deposit_bank_transaction_unique",
        "rinovyx_deposit_one_verified_payment_per_order",
        "rinovyx_deposit_one_seller_decision_per_order",
        "rinovyx_deposit_one_delivery_per_order",
        "rinovyx_deposit_one_buyer_receipt_confirmation_per_order",
        "rinovyx_deposit_one_share_recognition_per_order",
        "rinovyx_deposit_one_report_event_per_declaration"
      ]]
    );
    expect(result.rows.map(row => row.indexname).sort()).toEqual([
      "rinovyx_deposit_bank_transaction_unique",
      "rinovyx_deposit_one_buyer_receipt_confirmation_per_order",
      "rinovyx_deposit_one_delivery_per_order",
      "rinovyx_deposit_one_report_event_per_declaration",
      "rinovyx_deposit_one_seller_decision_per_order",
      "rinovyx_deposit_one_share_recognition_per_order",
      "rinovyx_deposit_one_verified_payment_per_order"
    ]);

    const triggers = await admin.query<{ trigger_name: string }>(
      `SELECT trigger_name
         FROM information_schema.triggers
        WHERE event_object_schema = 'public'
          AND event_object_table = 'rinovyx_deposit_ledger_events'`
    );
    expect(triggers.rows.map(row => row.trigger_name)).toEqual(
      expect.arrayContaining([
        "rinovyx_deposit_ledger_event_validate",
        "rinovyx_deposit_ledger_events_append_only",
        "rinovyx_seller_rejection_requires_full_refund"
      ])
    );
  });
  it("exposes manual deposit review only through audited platform finance functions and preserves future provider evidence", async () => {
    const reviewTable = await admin.query<{
      rls_enabled: boolean;
      rls_forced: boolean;
      app_can_select: boolean;
      app_can_insert: boolean;
      app_can_update: boolean;
      app_can_delete: boolean;
    }>(
      `SELECT rel.relrowsecurity AS rls_enabled,
              rel.relforcerowsecurity AS rls_forced,
              has_table_privilege('infinyx_app', rel.oid, 'SELECT') AS app_can_select,
              has_table_privilege('infinyx_app', rel.oid, 'INSERT') AS app_can_insert,
              has_table_privilege('infinyx_app', rel.oid, 'UPDATE') AS app_can_update,
              has_table_privilege('infinyx_app', rel.oid, 'DELETE') AS app_can_delete
         FROM pg_class rel
        WHERE rel.oid = 'public.rinovyx_deposit_declaration_reviews'::regclass`
    );
    expect(reviewTable.rows[0]).toEqual({
      rls_enabled: true, rls_forced: true,
      app_can_select: false, app_can_insert: false,
      app_can_update: false, app_can_delete: false
    });

    const functions = await admin.query<{
      proname: string;
      signature: string;
      security_definer: boolean;
      owner: string;
      app_can_execute: boolean;
    }>(
      `SELECT p.proname,
              p.oid::regprocedure::text AS signature,
              p.prosecdef AS security_definer,
              pg_get_userbyid(p.proowner) AS owner,
              has_function_privilege('infinyx_app', p.oid, 'EXECUTE') AS app_can_execute
         FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname IN (
            'platform_list_deposit_payment_declarations',
            'platform_get_deposit_payment_declaration',
            'platform_verify_deposit_payment_declaration',
            'platform_reject_deposit_payment_declaration'
          )
        ORDER BY p.proname`
    );
    expect(functions.rows).toHaveLength(4);
    for (const fn of functions.rows) {
      expect(fn.security_definer).toBe(true);
      expect(fn.owner).toBe(
        fn.proname === "platform_verify_deposit_payment_declaration"
          ? "infinyx_platform_deposit_verifier_executor"
          : "infinyx_platform_finance_executor"
      );
      expect(fn.app_can_execute).toBe(true);
    }

    const evidenceConstraint = await admin.query<{ definition: string }>(
      `SELECT pg_get_constraintdef(oid) AS definition
         FROM pg_constraint
        WHERE conrelid = 'public.rinovyx_deposit_ledger_events'::regclass
          AND conname = 'rinovyx_deposit_ledger_bank_evidence_shape_check'`
    );
    const normalizedConstraint = evidenceConstraint.rows[0]?.definition.replace(/\s+/gu, " ").toLowerCase() ?? "";
    // PostgreSQL deparses CHECK constraints with explicit casts; assert semantics, not exact formatting.
    expect(normalizedConstraint).toMatch(/actor_type\)?::text\s*=\s*'admin'(?:::text)?/u);
    expect(normalizedConstraint).toContain("bank_transaction_id is null");
    expect(normalizedConstraint).toContain("'bank'");
    expect(normalizedConstraint).toContain("'system'");

    const validator = await admin.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.validate_rinovyx_deposit_ledger_event()'::regprocedure) AS definition"
    );
    const normalizedValidator = validator.rows[0]?.definition.replace(/\\s+/gu, " ").toLowerCase() ?? "";
    expect(normalizedValidator).toContain("new.actor_type = 'admin'");
    expect(normalizedValidator).toContain("new.actor_type in ('bank', 'system')");
  });

  it("installs a tenant-scoped database chronology guard for refund ledger events", async () => {
    const trigger = await admin.query<{ tgname: string; table_name: string }>(
      `SELECT tgname, tgrelid::regclass::text AS table_name
         FROM pg_trigger
        WHERE NOT tgisinternal
          AND tgname = 'aaa_rinovyx_deposit_refund_event_chronology'`
    );
    expect(trigger.rows).toEqual([{
      tgname: "aaa_rinovyx_deposit_refund_event_chronology",
      table_name: "rinovyx_deposit_ledger_events"
    }]);

    const guard = await admin.query<{ definition: string; security_definer: boolean; config: string[] | null; owner_name: string; runtime_can_execute: boolean; app_can_execute: boolean; owner_can_login: boolean; owner_bypass_rls: boolean; owner_super: boolean; owner_can_create_schema: boolean; owner_can_create_trigger: boolean; public_can_execute: boolean }>(
      `SELECT pg_get_functiondef(p.oid) AS definition,
              p.prosecdef AS security_definer,
              p.proconfig AS config,
              pg_get_userbyid(p.proowner) AS owner_name,
              owner.rolcanlogin AS owner_can_login,
              owner.rolbypassrls AS owner_bypass_rls,
              owner.rolsuper AS owner_super,
              has_schema_privilege(owner.rolname,'public','CREATE') AS owner_can_create_schema,\n              has_table_privilege(owner.rolname,'public.rinovyx_deposit_ledger_events','TRIGGER') AS owner_can_create_trigger,
              CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='rinovyx_runtime')
                THEN has_function_privilege('rinovyx_runtime',p.oid,'EXECUTE') ELSE false END AS runtime_can_execute,
              has_function_privilege('infinyx_app',p.oid,'EXECUTE') AS app_can_execute,
              NOT EXISTS (
                SELECT 1
                  FROM aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) acl
                 WHERE acl.grantee=0 AND acl.privilege_type='EXECUTE'
              ) AS public_can_execute
         FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
         JOIN pg_roles owner ON owner.oid = p.proowner
        WHERE n.nspname = 'public'
          AND p.proname = 'guard_rinovyx_deposit_refund_event_chronology'`
    );
    expect(guard.rows).toHaveLength(1);
    expect(guard.rows[0]?.security_definer).toBe(true);
    expect(guard.rows[0]?.owner_name).toBe("infinyx_platform_refund_order_executor");
    expect(guard.rows[0]?.owner_can_login).toBe(false);
    expect(guard.rows[0]?.owner_bypass_rls).toBe(true);
    expect(guard.rows[0]?.owner_super).toBe(false);
    expect(guard.rows[0]?.owner_can_create_schema).toBe(false);\n    expect(guard.rows[0]?.owner_can_create_trigger).toBe(false);
    expect(guard.rows[0]?.runtime_can_execute).toBe(false);
    expect(guard.rows[0]?.app_can_execute).toBe(false);
    expect(guard.rows[0]?.public_can_execute).toBe(false);
    expect(guard.rows[0]?.config ?? []).toContain("row_security=off");
    const normalized = guard.rows[0]?.definition.replace(/\\s+/gu, " ").toLowerCase() ?? "";
    expect(normalized).toContain("current_setting('app.tenant_id', true) is distinct from new.tenant_id");
    expect(normalized).toContain("from public.orders");
    expect(normalized).toContain("for update");
    expect(normalized.indexOf("for update")).toBeLessThan(normalized.indexOf("from public.rinovyx_deposit_ledger_events"));
    expect(normalized).toContain("new.event_type = 'refund_initiated'");
    expect(normalized).toContain("event_type = 'deposit_verified'");
    expect(normalized).toContain("new.event_type = 'refund_completed'");
    expect(normalized).toContain("event_type = 'refund_initiated'");
    expect(normalized).toContain("refund_reference = new.refund_reference");
    expect(normalized).toContain("new.occurred_at < reference_at");
  });

});
