import { describe, expect, it, vi } from "vitest";
import type { PoolClient } from "pg";
import { authorizePlatformPermission, isPlatformPermission } from "../../src/security/platform-authorization.js";
import { createTestPrincipal } from "./test-principal.js";

const USER_ID = "00000000-0000-4000-8000-000000000001";

describe("platform authorization policy", () => {
  it("recognizes only the explicit platform permission vocabulary", () => {
    expect(isPlatformPermission("platform.finance.payment.verify")).toBe(true);
    expect(isPlatformPermission("platform.customer.case.read")).toBe(true);
    expect(isPlatformPermission("platform.customer.review.moderate")).toBe(true);
    expect(isPlatformPermission("platform.finance.refund.complete")).toBe(true);
    expect(isPlatformPermission("platform.purchase.notification.read")).toBe(true);
    expect(isPlatformPermission("commission.payment.verify")).toBe(false);
    expect(isPlatformPermission("platform.superuser")).toBe(false);
  });

  it("denies a missing principal without querying the database", async () => {
    const query = vi.fn();
    const result = await authorizePlatformPermission(
      { query } as unknown as Pick<PoolClient, "query">,
      null,
      "platform.finance.payment.verify"
    );
    expect(result).toEqual({
      allowed: false,
      permission: "platform.finance.payment.verify",
      reason: "unauthenticated"
    });
    expect(query).not.toHaveBeenCalled();
  });

  it("denies unknown permissions by default without querying the database", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.example",
      audience: "infinyx-api",
      subject: "staff-1",
      userId: USER_ID
    });
    const query = vi.fn();
    const result = await authorizePlatformPermission(
      { query } as unknown as Pick<PoolClient, "query">,
      principal,
      "platform.root"
    );
    expect(result).toEqual({
      allowed: false,
      permission: "platform.root",
      reason: "unknown_permission"
    });
    expect(query).not.toHaveBeenCalled();
  });

  it("allows only a database-confirmed active staff permission", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.example",
      audience: "infinyx-api",
      subject: "staff-1",
      userId: USER_ID
    });
    const query = vi.fn().mockResolvedValueOnce({ rows: [{ decision: "allowed" }] });
    const result = await authorizePlatformPermission(
      { query } as unknown as Pick<PoolClient, "query">,
      principal,
      "platform.purchase.notification.read"
    );
    expect(result).toEqual({
      allowed: true,
      permission: "platform.purchase.notification.read"
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]?.[0]).toContain("platform_check_permission");
    expect(query.mock.calls[0]?.[1]).toEqual([USER_ID, "platform.purchase.notification.read"]);
  });

  it("resolves review moderation through the database-backed staff permission check", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.example",
      audience: "infinyx-api",
      subject: "review-moderator",
      userId: USER_ID
    });
    const query = vi.fn().mockResolvedValueOnce({ rows: [{ decision: "allowed" }] });
    const result = await authorizePlatformPermission(
      { query } as unknown as Pick<PoolClient, "query">,
      principal,
      "platform.customer.review.moderate"
    );
    expect(result).toEqual({
      allowed: true,
      permission: "platform.customer.review.moderate"
    });
    expect(query).toHaveBeenCalledWith(
      "SELECT public.platform_check_permission($1::uuid, $2) AS decision",
      [USER_ID, "platform.customer.review.moderate"]
    );
  });

  it("distinguishes inactive staff from a missing permission", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.example",
      audience: "infinyx-api",
      subject: "staff-1",
      userId: USER_ID
    });
    const inactiveClient = vi.fn().mockResolvedValueOnce({ rows: [{ decision: "staff_inactive" }] });
    const inactive = await authorizePlatformPermission(
      { query: inactiveClient } as unknown as Pick<PoolClient, "query">,
      principal,
      "platform.finance.payment.verify"
    );
    expect(inactive.reason).toBe("staff_inactive");

    const activeClient = vi.fn().mockResolvedValueOnce({ rows: [{ decision: "permission_missing" }] });
    const missing = await authorizePlatformPermission(
      { query: activeClient } as unknown as Pick<PoolClient, "query">,
      principal,
      "platform.finance.payment.verify"
    );
    expect(missing.reason).toBe("permission_missing");
  });
});
