import { describe, expect, it } from "vitest";
import { createTestPrincipal } from "./test-principal.js";
import {
  recordRinovyxSellerActivity,
  readRinovyxSellerActivityEvidence
} from "../../src/core/rinovyx-seller-activity-evidence.js";
import {
  TenantAuthorizationError,
  withTenantTransaction,
  type SqlQueryResult,
  type TenantSqlClient,
  type TenantSqlPool,
  type TenantTransaction
} from "../../src/persistence/tenant-transaction.js";

const principal = await createTestPrincipal({
  issuer: "https://identity.infinyx.test",
  audience: "infinyx-api",
  subject: "seller-activity-test",
  userId: "10000000-0000-4000-8000-000000000001",
  tenantId: "tenant-a"
});

function database() {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  let releaseCount = 0;
  let activeDays = 7;
  let lastActivityAt: Date | null = new Date("2026-12-18T10:00:00.000Z");
  const client: TenantSqlClient = {
    async query<Row>(sql: string, values?: readonly unknown[]): Promise<SqlQueryResult<Row>> {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{
          membership_id: "00000000-0000-4000-8000-000000000010",
          role: "owner", generation: 1, version: "1"
        } as Row], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO public.rinovyx_seller_activity_events")) {
        return { rows: [{ event_id: values?.[0] } as Row], rowCount: 1 };
      }
      if (sql.includes("count(DISTINCT (occurred_at AT TIME ZONE 'UTC')::date)")) {
        return { rows: [{
          active_panel_days: activeDays,
          last_activity_at: lastActivityAt
        } as Row], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release() { releaseCount += 1; }
  };
  const pool: TenantSqlPool = { async connect() { return client; } };
  return {
    calls, pool,
    setEvidence(days: number, last: Date | null) { activeDays = days; lastActivityAt = last; },
    get releaseCount() { return releaseCount; }
  };
}

describe("RINOVYX seller activity evidence", () => {
  it("records only allowlisted seller actions inside the authorized tenant transaction", async () => {
    const db = database();
    await withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      recordRinovyxSellerActivity(tx, principal, "catalogue.product.created")
    );
    const insert = db.calls.find(call => call.sql.includes("INSERT INTO public.rinovyx_seller_activity_events"));
    expect(insert?.values?.[1]).toBe("tenant-a");
    expect(insert?.values?.[2]).toBe(principal.userId);
    expect(insert?.values?.[3]).toBe("catalogue.product.created");
    expect(db.calls.at(-1)?.sql).toBe("COMMIT");
    expect(db.releaseCount).toBe(1);
  });

  it("rejects forged principals and expired transactions without writing evidence", async () => {
    const db = database();
    let captured: TenantTransaction | undefined;
    await withTenantTransaction(db.pool, principal, "tenant-a", async tx => { captured = tx; });
    await expect(recordRinovyxSellerActivity(captured!, { ...principal }, "order.confirmed"))
      .rejects.toBeInstanceOf(TenantAuthorizationError);
    await expect(recordRinovyxSellerActivity(captured!, principal, "order.confirmed"))
      .rejects.toBeInstanceOf(TenantAuthorizationError);
    expect(db.calls.some(call => call.sql.includes("INSERT INTO public.rinovyx_seller_activity_events"))).toBe(false);
  });

  it("reads distinct UTC activity days from the authenticated tenant scope", async () => {
    const db = database();
    const evidence = await withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      readRinovyxSellerActivityEvidence(tx, principal)
    );
    const query = db.calls.find(call => call.sql.includes("count(DISTINCT"));
    expect(query?.values).toEqual(["tenant-a"]);
    expect(query?.sql).not.toMatch(/page_view|last_seen/i);
    expect(evidence).toEqual({
      activePanelDays: 7,
      lastActivityAt: "2026-12-18T10:00:00.000Z"
    });
  });

  it("returns an empty evidence state when no seller action exists", async () => {
    const db = database();
    db.setEvidence(0, null);
    const evidence = await withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      readRinovyxSellerActivityEvidence(tx, principal)
    );
    expect(evidence).toEqual({ activePanelDays: 0, lastActivityAt: null });
  });
});
