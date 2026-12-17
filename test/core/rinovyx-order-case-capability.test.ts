import { describe, expect, it } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import {
  createRinovyxOrderCaseCapability,
  RinovyxOrderCaseCapabilityUnavailableError
} from "../../src/core/rinovyx-order-case-capability.js";
import { createTestPrincipal } from "../security/test-principal.js";
import {
  withTenantTransaction,
  type SqlQueryResult,
  type TenantSqlClient,
  type TenantSqlPool
} from "../../src/persistence/tenant-transaction.js";

const tenantId = "00000000-0000-4000-8000-000000000010";
const principal = await createTestPrincipal({
  issuer: "https://identity.infinyx.test",
  audience: "infinyx-api",
  subject: "order-case-capability-test",
  userId: "10000000-0000-4000-8000-000000000001",
  tenantId: tenantId
});
const orderId = "00000000-0000-4000-8000-000000000050";
const caseId = "00000000-0000-4000-8000-000000000060";

function database() {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  let releaseCount = 0;
  let lockedState: string | null = "open";
  const cases = [{
    case_id: caseId,
    case_type: "complaint",
    reason_code: "item_not_as_described",
    state: "open",
    seller_response_code: null,
    buyer_response_code: null,
    submitted_at: new Date("2026-12-16T08:00:00.000Z"),
    updated_at: new Date("2026-12-16T08:00:00.000Z"),
    closed_at: null
  }];
  const events = [{
    case_id: caseId,
    actor_kind: "buyer",
    event_code: "case_submitted",
    occurred_at: new Date("2026-12-16T08:00:00.000Z")
  }];
  const client: TenantSqlClient = {
    async query<Row>(sql: string, values?: readonly unknown[]): Promise<SqlQueryResult<Row>> {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{
          membership_id: "00000000-0000-4000-8000-000000000020",
          role: "owner",
          generation: 1,
          version: "1"
        } as Row], rowCount: 1 };
      }
      if (sql.includes("FROM rinovyx_public_order_cases") && sql.includes("ORDER BY submitted_at")) {
        return { rows: cases as Row[], rowCount: cases.length };
      }
      if (sql.includes("FROM rinovyx_public_order_case_events")) {
        return { rows: events as Row[], rowCount: events.length };
      }
      if (sql.includes("SELECT state FROM rinovyx_public_order_cases")) {
        return { rows: lockedState === null ? [] : [{ state: lockedState } as Row], rowCount: lockedState === null ? 0 : 1 };
      }
      if (sql.includes("UPDATE rinovyx_public_order_cases")) {
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO rinovyx_public_order_case_events")) {
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release() { releaseCount += 1; }
  };
  const pool: TenantSqlPool = {
    async connect() { return client; },
    async query<Row>(): Promise<SqlQueryResult<Row>> { return { rows: [], rowCount: 0 }; }
  };
  return {
    pool,
    calls,
    cases,
    events,
    get releaseCount() { return releaseCount; },
    set lockedState(value: string | null) { lockedState = value; }
  };
}

describe("RINOVYX Core order-case capability", () => {
  it("lists tenant-scoped cases and their structured history", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderCaseCapability();
    core.register(capability.module);
    const db = database();

    await expect(withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.listOrderCases(tx, principal, orderId)
    )).rejects.toBeInstanceOf(RinovyxOrderCaseCapabilityUnavailableError);

    await core.initialize();
    await core.start();
    const result = await withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.listOrderCases(tx, principal, orderId)
    );

    expect(result.cases).toHaveLength(1);
    expect(result.events).toHaveLength(1);
    expect(db.calls.some(call => call.sql.includes("FROM rinovyx_public_order_cases"))).toBe(true);
    expect(db.calls.some(call => call.sql.includes("buyer_phone") || call.sql.includes("buyer_email"))).toBe(false);
    expect(db.releaseCount).toBe(2);
    await core.stop();
  });

  it("locks, updates and appends a structured seller response in one transaction", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderCaseCapability();
    core.register(capability.module);
    await core.initialize();
    await core.start();
    const db = database();

    const result = await withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.respondToOrderCase(tx, principal, orderId, caseId, "need_buyer_action")
    );

    expect(result).toBe("responded");
    const update = db.calls.find(call => call.sql.includes("UPDATE rinovyx_public_order_cases"));
    expect(update?.values).toEqual(["responded", "need_buyer_action", principal.userId, tenantId, orderId, caseId]);
    const event = db.calls.find(call => call.sql.includes("INSERT INTO rinovyx_public_order_case_events"));
    expect(event?.values?.slice(1)).toEqual([tenantId, caseId, principal.userId, "buyer_action_requested"]);
    expect(db.releaseCount).toBe(1);
    await core.stop();
  });

  it("distinguishes missing and already-closed cases without writing events", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderCaseCapability();
    core.register(capability.module);
    await core.initialize();
    await core.start();

    const missing = database();
    missing.lockedState = null;
    const missingResult = await withTenantTransaction(missing.pool, principal, tenantId, tx =>
      capability.port.respondToOrderCase(tx, principal, orderId, caseId, "received")
    );
    expect(missingResult).toBe("not_found");
    expect(missing.calls.some(call => call.sql.includes("UPDATE rinovyx_public_order_cases"))).toBe(false);

    const closed = database();
    closed.lockedState = "closed";
    const closedResult = await withTenantTransaction(closed.pool, principal, tenantId, tx =>
      capability.port.respondToOrderCase(tx, principal, orderId, caseId, "received")
    );
    expect(closedResult).toBe("already_closed");
    expect(closed.calls.some(call => call.sql.includes("INSERT INTO rinovyx_public_order_case_events"))).toBe(false);
    await core.stop();
  });

  it("rejects invalid selectors and becomes unavailable after stop", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderCaseCapability();
    core.register(capability.module);
    await core.initialize();
    await core.start();
    const db = database();

    await expect(withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.listOrderCases(tx, principal, "not-a-uuid")
    )).rejects.toThrow("orderId must be a UUID.");

    await core.stop();
    await expect(withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.respondToOrderCase(tx, principal, orderId, caseId, "received")
    )).rejects.toBeInstanceOf(RinovyxOrderCaseCapabilityUnavailableError);
  });
});
