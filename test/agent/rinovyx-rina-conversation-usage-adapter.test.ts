import { describe, expect, it, vi } from "vitest";
import { createRinovyxRinaConversationUsageAdapter } from "../../src/agent/rinovyx-rina-conversation-usage-adapter.js";
import type { RinovyxMarketingUsageGuard } from "../../src/core/rinovyx-marketing-language-provider.js";

function fixture(maximumInputTokens = 12_000, maximumOutputTokens = 3_000) {
  const reservation = {
    maximumInputTokens,
    maximumOutputTokens,
    markDispatched: vi.fn(async () => true),
    settle: vi.fn(async () => "SETTLED" as const),
    markUnknownOutcome: vi.fn(async () => undefined),
    releaseBeforeDispatch: vi.fn(async () => undefined)
  };
  const guard = {
    reserve: vi.fn(async () => reservation)
  } as unknown as RinovyxMarketingUsageGuard;
  return { guard, reservation };
}

describe("Rina conversation durable usage adapter", () => {
  it("uses a dedicated conversation operation class and maps ledger transitions", async () => {
    const f = fixture();
    const adapter = createRinovyxRinaConversationUsageAdapter(f.guard);
    const reservation = await adapter.reserve({
      tenantId: "tenant-a",
      subjectId: "seller-a",
      conversationId: "00000000-0000-4000-8000-000000000123",
      requestFingerprint: "a".repeat(64),
      maximumInputTokens: 12_000,
      maximumOutputTokens: 3_000
    });
    expect(f.guard.reserve).toHaveBeenCalledWith({
      operationClass: "marketing.agent_conversation",
      requestFingerprint: "a".repeat(64)
    });
    expect(reservation).not.toBeNull();
    await expect(reservation!.markDispatched()).resolves.toBe(true);
    await expect(reservation!.settle({
      inputTokens: 120,
      outputTokens: 30,
      requestId: "provider-request-1",
      evidenceHash: "b".repeat(64)
    })).resolves.toBe(true);
    expect(f.reservation.settle).toHaveBeenCalledWith({
      inputTokens: 120,
      outputTokens: 30,
      providerRequestId: "provider-request-1",
      evidenceHash: "b".repeat(64)
    });
    await reservation!.markUnknownOutcome();
    expect(f.reservation.markUnknownOutcome).toHaveBeenCalledOnce();
  });

  it("releases a reservation when the configured token ceiling is too low", async () => {
    const f = fixture(2_000, 500);
    const adapter = createRinovyxRinaConversationUsageAdapter(f.guard);
    const reservation = await adapter.reserve({
      tenantId: "tenant-a",
      subjectId: "seller-a",
      conversationId: "00000000-0000-4000-8000-000000000123",
      requestFingerprint: "c".repeat(64),
      maximumInputTokens: 12_000,
      maximumOutputTokens: 3_000
    });
    expect(reservation).toBeNull();
    expect(f.reservation.releaseBeforeDispatch).toHaveBeenCalledWith("c".repeat(64));
    expect(f.reservation.markDispatched).not.toHaveBeenCalled();
  });

  it("treats ledger reconciliation-required settlement as not settled", async () => {
    const f = fixture();
    f.reservation.settle.mockResolvedValue("RECONCILIATION_REQUIRED" as never);
    const adapter = createRinovyxRinaConversationUsageAdapter(f.guard);
    const reservation = await adapter.reserve({
      tenantId: "tenant-a",
      subjectId: "seller-a",
      conversationId: "00000000-0000-4000-8000-000000000123",
      requestFingerprint: "d".repeat(64),
      maximumInputTokens: 12_000,
      maximumOutputTokens: 3_000
    });
    await expect(reservation!.settle({
      inputTokens: 1, outputTokens: 1, requestId: null, evidenceHash: "e".repeat(64)
    })).resolves.toBe(false);
  });
});
