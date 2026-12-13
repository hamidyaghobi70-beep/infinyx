import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxCommissionRouter } from "../../src/api/rinovyx-commission-router.js";
import { createTenantRouter } from "../../src/api/tenant-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const tenantId = "tenant-api-authorization-test";
const actorUserId = "10000000-0000-4000-8000-000000000001";
const targetMembershipId = "20000000-0000-4000-8000-000000000002";

function authorizationPool(role: string) {
  const statements: string[] = [];
  const client = {
    async query(sql: string) {
      statements.push(sql);
      if (sql.includes("INSERT INTO security_audit_events")) {
        return { rows: [{ event_id: "50000000-0000-4000-8000-000000000005" }], rowCount: 1 };
      }
      if (sql.includes("infinyx_lock_managed_tenant_membership")) {
        return {
          rows: [{
            membership_id: targetMembershipId,
            user_id: "40000000-0000-4000-8000-000000000004",
            role: "manager",
            status: "active",
            generation: 1,
            version: "1"
          }],
          rowCount: 1
        };
      }
      if (sql.includes("infinyx_get_active_tenant_membership")) {
        return {
          rows: [{
            membership_id: "30000000-0000-4000-8000-000000000003",
            role,
            status: "active",
            generation: 1,
            version: "1"
          }],
          rowCount: 1
        };
      }
      if (sql.includes("infinyx_get_active_tenant_membership") && sql.includes("FOR UPDATE")) {
        return {
          rows: [{
            membership_id: targetMembershipId,
            user_id: "40000000-0000-4000-8000-000000000004",
            role: "manager",
            status: "active",
            generation: 1,
            version: "1"
          }],
          rowCount: 1
        };
      }
      if (sql.startsWith("UPDATE tenant_memberships")) {
        return { rows: [{ membership_id: targetMembershipId }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {}
  };
  return {
    statements,
    pool: {
      connect: async () => client,
      query: async () => ({ rows: [], rowCount: 0 })
    }
  };
}

async function appFor(router: express.Router) {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "tenant-api-authorization-test",
    userId: actorUserId
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(express.json());
  app.use(router);
  return app;
}

describe("RINOVYX tenant authorization API role boundaries", () => {
  it.each(["admin", "manager", "editor", "viewer"])(
    "keeps %s from accessing the disabled merchant commission-rate mutation",
    async role => {
      const { pool, statements } = authorizationPool(role);
      const app = await appFor(createRinovyxCommissionRouter(pool as never));

      const response = await request(app)
        .post("/commission/rates")
        .query({ tenantId })
        .send({ rateBps: 750, reason: "Approved rate policy test" });

      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: "commission_rate_operation_not_available" });
      expect(statements.some(sql => sql.includes("INSERT INTO rinovyx_store_commission_rate_rules"))).toBe(false);
      expect(statements.some(sql => sql.includes("pg_advisory_xact_lock"))).toBe(false);
      expect(statements).toHaveLength(0);
      expect(statements.at(-1)).toBeUndefined();
    }
  );

  it.each(["manager", "editor", "viewer"])(
    "denies %s from changing another member's status",
    async role => {
      const { pool, statements } = authorizationPool(role);
      const app = await appFor(createTenantRouter(pool as never));

      const response = await request(app)
        .patch(`/tenant/members/${targetMembershipId}/status`)
        .query({ tenantId })
        .send({ status: "suspended" });

      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: "tenant_not_found" });
      expect(statements.some(sql => sql.includes("infinyx_lock_managed_tenant_membership"))).toBe(false);
      expect(statements.some(sql => sql.includes("UPDATE tenant_memberships"))).toBe(false);
      expect(statements.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(true);
      expect(statements.at(-1)).toBe("COMMIT");
    }
  );

  it("allows Admin to manage a non-owner member, matching the current role policy", async () => {
    const { pool, statements } = authorizationPool("admin");
    const app = await appFor(createTenantRouter(pool as never));

    const response = await request(app)
      .patch(`/tenant/members/${targetMembershipId}/status`)
      .query({ tenantId })
      .send({ status: "suspended" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "updated" });
    expect(statements.some(sql => sql.includes("infinyx_get_active_tenant_membership") && sql.includes("FOR UPDATE"))).toBe(true);
    expect(statements.some(sql => sql.includes("UPDATE tenant_memberships"))).toBe(true);
    expect(statements.some(sql => sql.includes("INSERT INTO tenant_membership_audit_events"))).toBe(true);
    expect(statements.at(-1)).toBe("COMMIT");
  });
});
