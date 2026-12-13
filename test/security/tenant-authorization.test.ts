import { describe, expect, it } from "vitest";
import { evaluateTenantPermission, getTenantUiCapabilities, TENANT_PERMISSIONS } from "../../src/security/tenant-authorization.js";

describe("central tenant permission policy", () => {

  it("projects seller UI capabilities from the central role policy", () => {
    expect(getTenantUiCapabilities("owner")).toEqual({
      canManageStoreSettings: true, canReadMembers: true, canManageMembers: true
    });
    expect(getTenantUiCapabilities("admin")).toEqual({
      canManageStoreSettings: true, canReadMembers: true, canManageMembers: true
    });
    expect(getTenantUiCapabilities("manager")).toEqual({
      canManageStoreSettings: false, canReadMembers: true, canManageMembers: false
    });
    expect(getTenantUiCapabilities("editor")).toEqual({
      canManageStoreSettings: false, canReadMembers: true, canManageMembers: false
    });
    expect(getTenantUiCapabilities("viewer")).toEqual({
      canManageStoreSettings: false, canReadMembers: true, canManageMembers: false
    });
  });

  it("grants owner the declared tenant permission set", () => {
    expect(evaluateTenantPermission("owner", "security.audit.read")).toBe(true);
    expect(evaluateTenantPermission("owner", "tenant.members.manage")).toBe(true);
    expect(evaluateTenantPermission("owner", "commission.dispute.review")).toBe(true);
    expect(evaluateTenantPermission("owner", "commission.adjustment.propose")).toBe(true);
    expect(evaluateTenantPermission("owner", "commission.payment.verify")).toBe(false);
  });

  it("restricts customer payment receipt declarations to the store owner", () => {
    expect(TENANT_PERMISSIONS).toContain("order.payment.receipt.record");
    expect(evaluateTenantPermission("owner", "order.payment.receipt.record")).toBe(true);
    for (const role of ["admin", "manager", "editor", "viewer"] as const) {
      expect(evaluateTenantPermission(role, "order.payment.receipt.record")).toBe(false);
    }
  });

  it("keeps administrator access broad but separates security audit access", () => {
    expect(evaluateTenantPermission("admin", "tenant.members.manage")).toBe(true);
    expect(evaluateTenantPermission("admin", "security.audit.read")).toBe(false);
    expect(evaluateTenantPermission("admin", "commission.read")).toBe(true);
    expect(evaluateTenantPermission("admin", "commission.manage")).toBe(false);
    expect(evaluateTenantPermission("admin", "commission.payment.verify")).toBe(false);
    expect(evaluateTenantPermission("admin", "commission.dispute.submit")).toBe(false);
    expect(evaluateTenantPermission("admin", "commission.dispute.review")).toBe(false);
    expect(evaluateTenantPermission("admin", "commission.adjustment.propose")).toBe(false);
    expect(evaluateTenantPermission("admin", "integration.manage")).toBe(false);
  });

  it("limits buyer PII access to owner, admin and manager roles", () => {
    expect(TENANT_PERMISSIONS).toContain("order.buyer_contact.read");
    for (const role of ["owner", "admin", "manager"] as const) {
      expect(evaluateTenantPermission(role, "order.buyer_contact.read")).toBe(true);
    }
    for (const role of ["editor", "viewer"] as const) {
      expect(evaluateTenantPermission(role, "order.buyer_contact.read")).toBe(false);
    }
    expect(evaluateTenantPermission("viewer", "order.read")).toBe(true);
  });

  it("limits managers to operational permissions", () => {
    expect(evaluateTenantPermission("manager", "order.cancel")).toBe(true);
    expect(evaluateTenantPermission("manager", "sales.reply.suggest")).toBe(true);
    expect(evaluateTenantPermission("manager", "marketing.manage")).toBe(true);
    expect(evaluateTenantPermission("manager", "tenant.members.manage")).toBe(false);
    expect(evaluateTenantPermission("manager", "integration.manage")).toBe(false);
    expect(evaluateTenantPermission("manager", "commission.payment.verify")).toBe(false);
    expect(evaluateTenantPermission("manager", "commission.read")).toBe(true);
    expect(evaluateTenantPermission("manager", "commission.dispute.submit")).toBe(false);
    expect(evaluateTenantPermission("manager", "commission.dispute.review")).toBe(false);
    expect(evaluateTenantPermission("manager", "commission.adjustment.propose")).toBe(false);
  });

  it("limits editors to business editing without tenant administration", () => {
    expect(evaluateTenantPermission("editor", "product.update")).toBe(true);
    expect(evaluateTenantPermission("editor", "marketing.manage")).toBe(true);
    expect(evaluateTenantPermission("editor", "sales.reply.suggest")).toBe(false);
    expect(evaluateTenantPermission("editor", "order.cancel")).toBe(false);
    expect(evaluateTenantPermission("editor", "tenant.settings.manage")).toBe(false);
    expect(evaluateTenantPermission("editor", "commission.payment.verify")).toBe(false);
    expect(evaluateTenantPermission("editor", "commission.read")).toBe(true);
    expect(evaluateTenantPermission("editor", "commission.dispute.submit")).toBe(false);
    expect(evaluateTenantPermission("editor", "commission.adjustment.propose")).toBe(false);
    expect(evaluateTenantPermission("editor", "commission.dispute.review")).toBe(false);
  });

  it("grants Follow-up management only to owner, admin and editor", () => {
    for (const role of ["owner", "admin", "editor"] as const) {
      expect(evaluateTenantPermission(role, "customer.followup.manage")).toBe(true);
    }
    for (const role of ["manager", "viewer"] as const) {
      expect(evaluateTenantPermission(role, "customer.followup.manage")).toBe(false);
    }
  });

  it("restricts every financial mutation to owner while preserving non-owner read access", () => {
    const financialMutations = TENANT_PERMISSIONS.filter(
      permission => permission.startsWith("commission.") && permission !== "commission.read"
    );
    expect(financialMutations.length).toBeGreaterThan(0);
    for (const permission of financialMutations) {
      expect(evaluateTenantPermission("owner", permission)).toBe(true);
      for (const role of ["admin", "manager", "editor", "viewer"] as const) {
        expect(evaluateTenantPermission(role, permission), `${role} must not have ${permission}`).toBe(false);
      }
    }
    for (const role of ["admin", "manager", "editor", "viewer"] as const) {
      expect(evaluateTenantPermission(role, "commission.read")).toBe(true);
    }
  });

  it("keeps sales reply suggestions independent from marketing management", () => {
    expect(TENANT_PERMISSIONS).toContain("sales.reply.suggest");
    expect(evaluateTenantPermission("manager", "sales.reply.suggest")).toBe(true);
    expect(evaluateTenantPermission("viewer", "sales.reply.suggest")).toBe(false);
    expect(evaluateTenantPermission("manager", "marketing.manage")).toBe(true);
    expect(evaluateTenantPermission("viewer", "marketing.manage")).toBe(false);
  });

  it("keeps viewers read-only and denies unknown permissions by default", () => {
    expect(evaluateTenantPermission("viewer", "customer.read")).toBe(true);
    expect(evaluateTenantPermission("viewer", "sales.reply.suggest")).toBe(false);
    expect(evaluateTenantPermission("viewer", "marketing.manage")).toBe(false);
    expect(evaluateTenantPermission("viewer", "customer.update")).toBe(false);
    expect(evaluateTenantPermission("viewer", "commission.payment.verify")).toBe(false);
    expect(evaluateTenantPermission("viewer", "commission.dispute.submit")).toBe(false);
    expect(evaluateTenantPermission("viewer", "commission.adjustment.propose")).toBe(false);
    expect(evaluateTenantPermission("viewer", "unknown.superuser")).toBe(false);
  });
});
