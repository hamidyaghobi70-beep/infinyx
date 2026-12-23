import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const routerSource = readFileSync("src/api/rinovyx-phone-otp-router.ts", "utf8");

describe("RINOVYX OTP API durable abuse-limit wiring", () => {
  it("applies independent short-window account, user, tenant, phone and IP send limits", () => {
    for (const fragment of [
      'limit: 3',
      'limit: 5',
      'limit: 10',
      '"rinovyx-otp-user-send"',
      '"rinovyx-otp-tenant-send"',
      '"rinovyx-otp-phone-send"',
      '"rinovyx-otp-ip-send"',
      'getAuthenticatedPrincipal(request)?.userId ?? "unauth"',
      'safeTenantId(request.body?.tenantId) || "invalid-tenant"'
    ]) {
      expect(routerSource).toContain(fragment);
    }
    const route = routerSource.match(/router\\.post\\("\/phone-verification\/challenges",([\\s\\S]*?)async \\(request:/u)?.[1] ?? "";
    for (const middleware of [
      "accountSendLimit", "userSendLimit", "tenantSendLimit", "phoneSendLimit", "ipSendLimit"
    ]) {
      expect(route).toContain(middleware);
    }
  });

  it("applies independent daily account, user, tenant, phone and IP send limits", () => {
    for (const fragment of [
      '"rinovyx-otp-user-daily"',
      '"rinovyx-otp-tenant-daily"',
      '"rinovyx-otp-phone-daily"',
      '"rinovyx-otp-ip-daily"',
      'limit: 20',
      'limit: 30'
    ]) {
      expect(routerSource).toContain(fragment);
    }
    const route = routerSource.match(/router\\.post\\("\/phone-verification\/challenges",([\\s\\S]*?)async \\(request:/u)?.[1] ?? "";
    for (const middleware of [
      "accountDailySendLimit", "userDailySendLimit", "tenantDailySendLimit",
      "phoneDailySendLimit", "ipDailySendLimit"
    ]) {
      expect(route).toContain(middleware);
    }
  });

  it("applies independent user and tenant verification limits before code verification", () => {
    for (const fragment of [
      '"rinovyx-otp-verify-user"',
      '"rinovyx-otp-verify-tenant"',
      'limit: 20',
      'limit: 30'
    ]) {
      expect(routerSource).toContain(fragment);
    }
    const route = routerSource.match(/router\\.post\\("\/phone-verification\/challenges\/:eventId\/verify",([\\s\\S]*?)async \\(request:/u)?.[1] ?? "";
    for (const middleware of [
      "verifyLimit", "verifyUserLimit", "verifyTenantLimit", "verifyPhoneLimit", "verifyIpLimit"
    ]) {
      expect(route).toContain(middleware);
    }
  });

  it("uses the shared PostgreSQL HMAC-keyed store for every independent limit", () => {
    expect(routerSource.match(/new PostgresRateLimitStore\\(/gu)?.length).toBe(14);
    expect(routerSource).not.toContain("MemoryStore");
  });
});
