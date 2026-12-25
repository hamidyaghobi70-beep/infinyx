import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX wallet executor column-level deposit access", () => {
  let admin: Pool;

  beforeAll(async () => {
    admin = new Pool({ connectionString: databaseUrl, ssl: false });
  }, 30_000);

  afterAll(async () => {
    await admin?.end();
  });

  it("removes table-wide reads while preserving only required operational columns", async () => {
    const tables = [
      "rinovyx_buyer_order_account_links",
      "orders",
      "rinovyx_deposit_order_snapshots",
      "rinovyx_deposit_ledger_events"
    ];
    for (const table of tables) {
      const result = await admin.query<{ allowed: boolean }>(
        "SELECT has_table_privilege('infinyx_rinovyx_wallet_executor', $1, 'SELECT') AS allowed",
        [`public.${table}`]
      );
      expect(result.rows[0]?.allowed, `${table} must not have table-wide SELECT`).toBe(false);
    }

    const allowedColumns: Record<string, string[]> = {
      rinovyx_buyer_order_account_links: ["tenant_id", "order_id", "buyer_user_id"],
      orders: ["tenant_id", "order_id", "status", "cancelled_at", "order_origin"],
      rinovyx_deposit_order_snapshots: [
        "tenant_id", "order_id", "deposit_minor_units", "currency_code",
        "currency_minor_unit_exponent"
      ],
      rinovyx_deposit_ledger_events: [
        "tenant_id", "order_id", "event_id", "event_type", "amount_minor_units"
      ]
    };

    for (const [table, columns] of Object.entries(allowedColumns)) {
      for (const column of columns) {
        const result = await admin.query<{ allowed: boolean }>(
          "SELECT has_column_privilege('infinyx_rinovyx_wallet_executor', $1, $2, 'SELECT') AS allowed",
          [`public.${table}`, column]
        );
        expect(result.rows[0]?.allowed, `${table}.${column} must remain readable`).toBe(true);
      }
    }
  });

  it("cannot read private bank-transfer and payment-evidence columns", async () => {
    const deniedColumns = [
      ["rinovyx_deposit_ledger_events", "bank_transaction_id"],
      ["rinovyx_deposit_ledger_events", "bank_settled_at"],
      ["rinovyx_deposit_ledger_events", "destination_account_ref"],
      ["rinovyx_deposit_ledger_events", "transfer_reference"],
      ["rinovyx_deposit_ledger_events", "refund_reference"],
      ["rinovyx_deposit_ledger_events", "actor_user_id"],
      ["rinovyx_deposit_order_snapshots", "seller_deposit_terms_acceptance_id"],
      ["rinovyx_deposit_order_snapshots", "commission_policy_version"]
    ];
    for (const [table, column] of deniedColumns) {
      const result = await admin.query<{ allowed: boolean }>(
        "SELECT has_column_privilege('infinyx_rinovyx_wallet_executor', $1, $2, 'SELECT') AS allowed",
        [`public.${table}`, column]
      );
      expect(result.rows[0]?.allowed, `${table}.${column} must be denied`).toBe(false);
    }
  });
});
