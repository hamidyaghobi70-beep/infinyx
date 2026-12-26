import { describe, expect, it, vi } from "vitest";
import {
  RinovyxPhoneOtpService,
  type RinovyxPhoneOtpRepository
} from "../../src/core/rinovyx-phone-otp-service.js";
import type { RinovyxPhoneOtpChallenge, RinovyxPhoneOtpSecrets, RinovyxSmsProvider } from "../../src/core/rinovyx-phone-otp.js";

const secrets: RinovyxPhoneOtpSecrets = {
  challengeHmacKey: Buffer.alloc(32, 0x41),
  phoneFingerprintHmacKey: Buffer.alloc(32, 0x82)
};
const now = new Date("2026-12-23T00:00:00.000Z");

function harness(delivery: "accepted" | "rejected" | "unknown" = "accepted", providerOverride?: RinovyxSmsProvider) {
  let challenge: RinovyxPhoneOtpChallenge | null = null;
  let deliveredCode: string | null = null;
  let sends = 0;
  let failedAttempts = 0;
  let consumed = false;
  let createResult: "created" | "rate_limited" | "cooldown" = "created";
  const deliveryEvents: Array<{ status: string; providerMessageRef?: string }> = [];

  const repository: RinovyxPhoneOtpRepository = {
    async createChallenge(value) {
      if (createResult === "created") challenge = value;
      return createResult;
    },
    async recordDelivery(value) {
      deliveryEvents.push({ status: value.status, ...(value.providerMessageRef ? { providerMessageRef: value.providerMessageRef } : {}) });
    },
    async verifyProof(input) {
      if (!challenge || consumed || challenge.eventId !== input.eventId ||
          challenge.tenantId !== input.tenantId || challenge.userId !== input.userId ||
          challenge.expiresAt.getTime() <= input.attemptedAt.getTime()) return null;
      if (challenge.phoneFingerprint !== input.phoneFingerprint ||
          !challenge.codeDigest.equals(input.candidateDigest)) {
        failedAttempts += 1;
        return null;
      }
      consumed = true;
      return input.attemptedAt;
    }
  };

  const provider: RinovyxSmsProvider = providerOverride ?? {
    async sendVerificationCode(input) {
      sends += 1;
      deliveredCode = input.code;
      expect(input.destinationE164).toBe("+989121234567");
      expect(input.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/u);
      return { status: delivery, providerMessageRef: "provider-ref-1" };
    }
  };
  const service = new RinovyxPhoneOtpService({ repository, provider, secrets });
  return {
    service, repository, deliveryEvents,
    get challenge() { return challenge; },
    get deliveredCode() { return deliveredCode; },
    get sends() { return sends; },
    get failedAttempts() { return failedAttempts; },
    get consumed() { return consumed; },
    set createResult(value: "created" | "rate_limited" | "cooldown") { createResult = value; }
  };
}

describe("RINOVYX provider-neutral seller phone OTP service", () => {
  it("persists a challenge before sending and records only normalized delivery metadata", async () => {
    const h = harness("accepted");
    const result = await h.service.issue({
      tenantId: "tenant-otp-test",
      userId: "seller-otp-test",
      phoneE164: "+989121234567",
      now
    });
    expect(result.status).toBe("accepted");
    expect(h.challenge?.codeDigest).toBeInstanceOf(Buffer);
    expect(h.challenge).not.toHaveProperty("code");
    expect(h.deliveredCode).toMatch(/^[0-9]{6}$/u);
    expect(h.deliveryEvents).toEqual([{ status: "accepted", providerMessageRef: "provider-ref-1" }]);
    expect(h.sends).toBe(1);
  });

  it("does not send when durable issuance policy rejects a request", async () => {
    const h = harness();
    h.createResult = "rate_limited";
    await expect(h.service.issue({
      tenantId: "tenant-otp-test", userId: "seller-otp-test", phoneE164: "+989121234567", now
    })).resolves.toEqual({ status: "rate_limited" });
    expect(h.sends).toBe(0);
  });

  it("treats a bounded provider timeout as unknown and never retries automatically", async () => {
    vi.useFakeTimers();
    let sends = 0;
    const hangingProvider: RinovyxSmsProvider = {
      async sendVerificationCode() {
        sends += 1;
        return new Promise(() => undefined);
      }
    };
    try {
      const h = harness("accepted", hangingProvider);
      const pending = h.service.issue({
        tenantId: "tenant-otp-test", userId: "seller-otp-test",
        phoneE164: "+989121234567", now
      });
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(8_000);
      const result = await pending;
      expect(result.status).toBe("delivery_unknown");
      expect(sends).toBe(1);
      expect(h.deliveryEvents).toEqual([{ status: "unknown" }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves cooldown and rate-limit decisions from durable storage", async () => {
    const h = harness();
    h.createResult = "cooldown";
    await expect(h.service.issue({
      tenantId: "tenant-otp-test", userId: "seller-otp-test",
      phoneE164: "+989121234567", now
    })).resolves.toEqual({ status: "cooldown" });
    h.createResult = "rate_limited";
    await expect(h.service.issue({
      tenantId: "tenant-otp-test", userId: "seller-otp-test",
      phoneE164: "+989121234567", now
    })).resolves.toEqual({ status: "rate_limited" });
    expect(h.sends).toBe(0);
  });

  it("does not blindly retry rejected or uncertain provider outcomes", async () => {
    for (const status of ["rejected", "unknown"] as const) {
      const h = harness(status);
      const result = await h.service.issue({
        tenantId: "tenant-otp-test", userId: "seller-otp-test", phoneE164: "+989121234567", now
      });
      expect(result.status).toBe(status === "rejected" ? "delivery_rejected" : "delivery_unknown");
      expect(h.sends).toBe(1);
    }
  });

  it("requires authenticated tenant/user scope and consumes a valid challenge once", async () => {
    const h = harness();
    const issued = await h.service.issue({
      tenantId: "tenant-otp-test", userId: "seller-otp-test", phoneE164: "+989121234567", now
    });
    expect(issued.status).toBe("accepted");
    if (issued.status !== "accepted") return;

    const verified = await h.service.verify({
      eventId: issued.eventId, tenantId: "tenant-otp-test", userId: "seller-otp-test",
      phoneE164: "+989121234567", code: h.deliveredCode!, now: new Date(now.getTime() + 1_000)
    });
    expect(verified.status).toBe("verified");
    if (verified.status === "verified") {
      expect(verified.eventId).toBe(issued.eventId);
      expect(verified.phoneFingerprint).toBe(h.challenge?.phoneFingerprint);
      expect(verified.verifiedAt).toEqual(new Date(now.getTime() + 1_000));
    }

    await expect(h.service.verify({
      eventId: issued.eventId, tenantId: "tenant-otp-test", userId: "seller-otp-test",
      phoneE164: "+989121234567", code: h.deliveredCode!, now: new Date(now.getTime() + 2_000)
    })).resolves.toEqual({ status: "invalid" });
  });

  it("records failed attempts and does not consume an incorrect code", async () => {
    const h = harness();
    const issued = await h.service.issue({
      tenantId: "tenant-otp-test", userId: "seller-otp-test", phoneE164: "+989121234567", now
    });
    if (issued.status !== "accepted") throw new Error("Expected provider acceptance.");
    await expect(h.service.verify({
      eventId: issued.eventId, tenantId: "tenant-otp-test", userId: "seller-otp-test",
      phoneE164: "+989121234567", code: h.deliveredCode === "000000" ? "000001" : "000000", now: new Date(now.getTime() + 1_000)
    })).resolves.toEqual({ status: "invalid" });
    expect(h.failedAttempts).toBe(1);
    expect(h.consumed).toBe(false);
  });

  it("returns a generic invalid result for a foreign tenant or user", async () => {
    const now = new Date("2026-12-23T00:00:00.000Z");
    const h = harness();
    const issued = await h.service.issue({
      tenantId: "tenant-otp-test", userId: "seller-otp-test", phoneE164: "+989121234567", now
    });
    if (issued.status !== "accepted") throw new Error("Expected mocked SMS delivery.");
    await expect(h.service.verify({
      eventId: issued.eventId, tenantId: "other-tenant", userId: "seller-otp-test",
      phoneE164: "+989121234567", code: h.deliveredCode!, now
    })).resolves.toEqual({ status: "invalid" });
    expect(h.failedAttempts).toBe(0);
  });
});
