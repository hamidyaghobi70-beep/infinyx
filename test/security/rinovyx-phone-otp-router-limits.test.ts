import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const routerSource = readFileSync("src/api/rinovyx-phone-otp-router.ts", "utf8").replace(/\r\n/gu, "\n");

function routeMiddlewareList(routeStart: string): string {
  const start = routerSource.indexOf(routeStart);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = routerSource.indexOf("async (request:", start);
  expect(end).toBeGreaterThan(start);
  return routerSource.slice(start, end);
}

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
    const route = routeMiddlewareList('router.post(\n    "/phone-verification/challenges",');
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
      '"rinovyx-otp-ip-daily"'
    ]) {
      expect(routerSource).toContain(fragment);
    }
    const route = routeMiddlewareList('router.post(\n    "/phone-verification/challenges",');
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
      '"rinovyx-otp-verify-tenant"'
    ]) {
      expect(routerSource).toContain(fragment);
    }
    const route = routeMiddlewareList('router.post(\n    "/phone-verification/challenges/:eventId/verify",');
    for (const middleware of [
      "verifyLimit", "verifyUserLimit", "verifyTenantLimit", "verifyPhoneLimit", "verifyIpLimit"
    ]) {
      expect(route).toContain(middleware);
    }
  });

  it("uses the shared PostgreSQL HMAC-keyed store for every independent limit", () => {
    expect(routerSource.match(/new PostgresRateLimitStore\(/gu)?.length).toBe(15);
    expect(routerSource).not.toContain("MemoryStore");
  });
});
