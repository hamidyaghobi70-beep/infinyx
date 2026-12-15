import { describe, expect, it, vi } from "vitest";
import {
  createAuthenticatedIntelligenceTaskRequest
} from "../../src/core/intelligence-core.js";
import { createRinovyxProductionLab } from "../lab/platform/rinovyx-production-lab.js";
import type { TenantSqlPool } from "../../src/persistence/tenant-transaction.js";
import { createRinovyxIntelligenceTenantAuthorizationPort } from "../../src/security/rinovyx-intelligence-tenant-authorization.js";
import { createTestPrincipal } from "./test-principal.js";

const tenantId = "00000000-0000-4000-8000-000000000001";
const otherTenantId = "00000000-0000-4000-8000-000000000002";

function createPool(options: { readonly role: string; readonly activeMembership?: boolean }): TenantSqlPool {
  return {
    connect: async () => ({
      query: async <Row = Record<string, unknown>>(sql: string, values: readonly unknown[] = []) => {
        let rows: Row[] = [];
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          const requestedTenantId = values[0];
          if (options.activeMembership !== false && requestedTenantId === tenantId) {
            rows = [{
              membership_id: "00000000-0000-4000-8000-000000000010",
              role: options.role,
              generation: 1,
              version: "1"
            } as Row];
          }
        }
        return { rows, rowCount: rows.length };
      },
      release: () => undefined
    })
  } as unknown as TenantSqlPool;
}

function createAuditSink() {
  const events: unknown[] = [];
  return {
    events,
    append: vi.fn(async (event: unknown) => { events.push(event); })
  };
}

describe("RINOVYX Intelligence Core verified tenant authorization", () => {
  it("builds dispatch requests only from a verified principal object", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "intelligence-authorized-user",
      userId: "00000000-0000-4000-8000-000000000111"
    });
    const request = createAuthenticatedIntelligenceTaskRequest(principal, {
      requestId: "verified-dispatch",
      tenantId,
      agentId: "marketing-agent",
      capability: "marketing-draft",
      input: { productName: "محصول نمونه" }
    });
    expect(request.principal).toBe(principal);
    expect(request.principalId).toBe(principal.userId);
    expect(Object.isFrozen(request)).toBe(true);
    expect(() => createAuthenticatedIntelligenceTaskRequest(
      { userId: principal.userId } as never,
      {
        requestId: "forged-dispatch",
        tenantId,
        agentId: "marketing-agent",
        capability: "marketing-draft",
        input: {}
      }
    )).toThrow("verified authenticated principal");
  });

  it("authorizes a verified manager only through the existing tenant transaction and permission policy", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "intelligence-manager",
      userId: "00000000-0000-4000-8000-000000000112"
    });
    const audit = createAuditSink();
    const port = createRinovyxIntelligenceTenantAuthorizationPort({
      pool: createPool({ role: "manager" }),
      auditSink: audit,
      permissionForCapability: (agentId, capability) =>
        agentId === "marketing-agent" && capability === "marketing-draft" ? "marketing.manage" : null
    });
    await expect(port.authorize({
      requestId: "manager-authorized",
      principalId: principal.userId,
      principal,
      tenantId,
      agentId: "marketing-agent",
      capability: "marketing-draft",
      signal: new AbortController().signal
    })).resolves.toBe(true);
    expect(audit.append).not.toHaveBeenCalled();
  });


  it("uses the verified tenant adapter when the real Intelligence Core dispatches a production engine", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "intelligence-core-integration",
      userId: "00000000-0000-4000-8000-000000000115"
    });
    const authorization = createRinovyxIntelligenceTenantAuthorizationPort({
      pool: createPool({ role: "manager" }),
      auditSink: createAuditSink(),
      permissionForCapability: (agentId, capability) =>
        agentId === "marketing-agent" && capability === "marketing-draft" ? "marketing.manage" : null
    });
    const lab = createRinovyxProductionLab({ authorization });
    await lab.harness.start();
    const request = createAuthenticatedIntelligenceTaskRequest(principal, {
      requestId: "verified-core-marketing-dispatch",
      tenantId,
      agentId: "marketing-agent",
      capability: "marketing-draft",
      input: {
        storeName: "فروشگاه آزمایشگاه",
        businessDescription: null,
        websiteUrl: null,
        productName: "محصول نمونه",
        productDescription: null,
        productCategory: null,
        priceMinorUnits: "120000",
        currencyCode: "IRR",
        channel: "instagram",
        character: "hana"
      }
    });
    await expect(lab.intelligenceCore.execute(request))
      .resolves.toMatchObject({ status: "completed", agentId: "marketing-agent" });
    await lab.harness.stop();
  });

  it("denies missing verified principals, unmapped capabilities, and cross-tenant memberships", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "intelligence-viewer",
      userId: "00000000-0000-4000-8000-000000000113"
    });
    const audit = createAuditSink();
    const port = createRinovyxIntelligenceTenantAuthorizationPort({
      pool: createPool({ role: "viewer" }),
      auditSink: audit,
      permissionForCapability: (agentId, capability) =>
        agentId === "marketing-agent" && capability === "marketing-draft" ? "marketing.manage" : null
    });
    const signal = new AbortController().signal;
    await expect(port.authorize({
      requestId: "missing-principal",
      principalId: principal.userId,
      tenantId,
      agentId: "marketing-agent",
      capability: "marketing-draft",
      signal
    })).resolves.toBe(false);
    await expect(port.authorize({
      requestId: "unmapped-capability",
      principalId: principal.userId,
      principal,
      tenantId,
      agentId: "marketing-agent",
      capability: "unmapped",
      signal
    })).resolves.toBe(false);
    await expect(port.authorize({
      requestId: "cross-tenant-membership",
      principalId: principal.userId,
      principal,
      tenantId: otherTenantId,
      agentId: "marketing-agent",
      capability: "marketing-draft",
      signal
    })).resolves.toBe(false);
    expect(audit.append).toHaveBeenCalled();
  });

  it("fails closed when the caller cancels before tenant authorization begins", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "intelligence-cancelled-user",
      userId: "00000000-0000-4000-8000-000000000114"
    });
    const controller = new AbortController();
    controller.abort();
    const port = createRinovyxIntelligenceTenantAuthorizationPort({
      pool: createPool({ role: "manager" }),
      auditSink: createAuditSink(),
      permissionForCapability: () => "marketing.manage"
    });
    await expect(port.authorize({
      requestId: "already-cancelled",
      principalId: principal.userId,
      principal,
      tenantId,
      agentId: "marketing-agent",
      capability: "marketing-draft",
      signal: controller.signal
    })).resolves.toBe(false);
  });
});
