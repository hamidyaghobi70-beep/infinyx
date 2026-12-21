import { describe, expect, it, vi } from "vitest";
import type { TenantTransaction } from "../../src/persistence/tenant-transaction.js";
import {
  markDurableAiProviderUsageDispatched,
  markDurableAiProviderUsageUnknown,
  releaseDurableAiProviderUsageBeforeDispatch,
  reserveDurableAiProviderUsage,
  settleDurableAiProviderUsage
} from "../../src/agent/postgres-ai-provider-usage-ledger.js";

function fakeTransaction(rows: unknown[] = []) {
  const query = vi.fn(async (_sql: string, _values?: readonly unknown[]) => rows);
  return { transaction: { query } as unknown as TenantTransaction, query };
}

describe("durable AI provider usage ledger repository", () => {
  it("maps a database reservation into a validated immutable dispatch contract", async () => {
    const { transaction, query } = fakeTransaction([{
      reservation_id: "00000000-0000-4000-8000-000000000001",
      state: "RESERVED",
      provider_id: "openai-compatible",
      model_id: "approved-model",
      pricing_version: "v1",
      currency_code: "IRR",
      maximum_input_tokens: "16000",
      maximum_output_tokens: "2048",
      reserved_maximum_minor_units: "7500"
    }]);
    const result = await reserveDurableAiProviderUsage(transaction, {
      tenantId: "tenant-1",
      operationClass: "marketing.content_draft",
      idempotencyKey: "request-1",
      requestFingerprint: "a".repeat(64),
      reservationId: "00000000-0000-4000-8000-000000000001"
    });
    expect(result).toMatchObject({
      providerId: "openai-compatible",
      modelId: "approved-model",
      maximumInputTokens: 16000,
      maximumOutputTokens: 2048,
      reservedMaximumMinorUnits: "7500"
    });
    expect(Object.isFrozen(result)).toBe(true);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("rinovyx_reserve_ai_provider_usage"),
      ["tenant-1", "marketing.content_draft", "request-1", "a".repeat(64), "00000000-0000-4000-8000-000000000001"]
    );
  });

  it("returns no reservation when the database policy is disabled or budget is exhausted", async () => {
    const { transaction } = fakeTransaction([]);
    await expect(reserveDurableAiProviderUsage(transaction, {
      tenantId: "tenant-1",
      operationClass: "marketing.content_draft",
      idempotencyKey: "request-2",
      requestFingerprint: "b".repeat(64),
      reservationId: "00000000-0000-4000-8000-000000000002"
    })).resolves.toBeNull();
  });

  it("uses only database state-transition functions for dispatch, ambiguity, and pre-dispatch release", async () => {
    const { transaction, query } = fakeTransaction([]);
    await markDurableAiProviderUsageDispatched(transaction, "tenant-1", "00000000-0000-4000-8000-000000000001");
    await markDurableAiProviderUsageUnknown(transaction, "tenant-1", "00000000-0000-4000-8000-000000000001");
    await releaseDurableAiProviderUsageBeforeDispatch(
      transaction, "tenant-1", "00000000-0000-4000-8000-000000000001", "c".repeat(64)
    );
    expect(query).toHaveBeenCalledTimes(3);
    expect(query.mock.calls[0]?.[0]).toContain("rinovyx_mark_ai_provider_usage_dispatched");
    expect(query.mock.calls[1]?.[0]).toContain("rinovyx_mark_ai_provider_usage_unknown");
    expect(query.mock.calls[2]?.[0]).toContain("rinovyx_release_ai_provider_usage");
  });

  it("settles only validated token counts and accepts explicit reconciliation status", async () => {
    const { transaction, query } = fakeTransaction([{ state: "SETTLED" }]);
    await expect(settleDurableAiProviderUsage(transaction, {
      tenantId: "tenant-1",
      reservationId: "00000000-0000-4000-8000-000000000001",
      inputTokens: 100,
      outputTokens: 50,
      providerRequestId: "provider-request-1",
      evidenceHash: "d".repeat(64)
    })).resolves.toBe("SETTLED");
    await expect(settleDurableAiProviderUsage(transaction, {
      tenantId: "tenant-1",
      reservationId: "00000000-0000-4000-8000-000000000001",
      inputTokens: -1,
      outputTokens: 50,
      providerRequestId: null,
      evidenceHash: "d".repeat(64)
    })).rejects.toThrow(/non-negative safe integers/);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("fails closed on malformed persisted token ceilings", async () => {
    const { transaction } = fakeTransaction([{
      reservation_id: "00000000-0000-4000-8000-000000000001",
      provider_id: "openai-compatible",
      model_id: "approved-model",
      pricing_version: "v1",
      currency_code: "IRR",
      maximum_input_tokens: "999999999999999999999",
      maximum_output_tokens: "2048",
      reserved_maximum_minor_units: "7500"
    }]);
    await expect(reserveDurableAiProviderUsage(transaction, {
      tenantId: "tenant-1",
      operationClass: "marketing.content_draft",
      idempotencyKey: "request-3",
      requestFingerprint: "e".repeat(64),
      reservationId: "00000000-0000-4000-8000-000000000003"
    })).rejects.toThrow(/safe integer range/);
  });
});
