import { describe, expect, it, vi } from "vitest";
import type { MemoryAddress, MemoryPort } from "../../src/core/contracts.js";
import { CompanionCharacterMemoryAdapter } from "../../src/core/companion-character-memory-adapter.js";
import { createCompanionMemoryAddress } from "../../src/core/companion-memory-document.js";

const scope = { tenantId: "tenant-1", userId: "user-1", characterId: "hamid" as const };
const document = {
  schemaVersion: 1,
  updatedAt: "2026-12-15T12:00:00.000Z",
  facts: [
    { id: "p1", kind: "preference", content: "پاسخ کوتاه فارسی", createdAt: "2026-12-15T10:00:00.000Z", expiresAt: null },
    { id: "g1", kind: "goal", content: "راه‌اندازی نسخه اول", createdAt: "2026-12-15T10:00:00.000Z", expiresAt: "2026-12-16T10:00:00.000Z" },
    { id: "x1", kind: "context", content: "اطلاعات منقضی", createdAt: "2026-12-14T10:00:00.000Z", expiresAt: "2026-12-15T11:00:00.000Z" }
  ]
};
function memoryPort(value: unknown): MemoryPort {
  return {
    read: vi.fn(async (_address: MemoryAddress) => value),
    write: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined)
  };
}
const request = { characterId: "hamid" as const, userId: "user-1", conversationId: "conv-1" };

describe("CompanionCharacterMemoryAdapter", () => {
  it("loads only the trusted tenant/user/character address and excludes expired facts", async () => {
    const memory = memoryPort(document);
    const adapter = new CompanionCharacterMemoryAdapter({
      memory,
      scopeResolver: { resolve: async () => scope },
      consent: { hasActiveConsent: async () => true },
      now: () => new Date("2026-12-15T12:30:00.000Z")
    });
    await expect(adapter.readSummary(request)).resolves.toBe("- ترجیح: پاسخ کوتاه فارسی\n- هدف: راه‌اندازی نسخه اول");
    expect(memory.read).toHaveBeenCalledWith(createCompanionMemoryAddress(scope));
    expect(memory.write).not.toHaveBeenCalled();
  });

  it("fails closed when the trusted host scope mismatches the requested user or character", async () => {
    const adapter = new CompanionCharacterMemoryAdapter({
      memory: memoryPort(document),
      scopeResolver: { resolve: async () => ({ ...scope, userId: "other-user" }) },
      consent: { hasActiveConsent: async () => true }
    });
    await expect(adapter.readSummary(request)).rejects.toThrow(/scope/);
  });

  it("returns null for missing or fully expired memory", async () => {
    const missing = new CompanionCharacterMemoryAdapter({
      memory: memoryPort(null),
      scopeResolver: { resolve: async () => scope },
      consent: { hasActiveConsent: async () => true }
    });
    await expect(missing.readSummary(request)).resolves.toBeNull();
    const expired = new CompanionCharacterMemoryAdapter({
      memory: memoryPort({ ...document, facts: [document.facts[2]] }),
      scopeResolver: { resolve: async () => scope },
      consent: { hasActiveConsent: async () => true },
      now: () => new Date("2026-12-15T12:00:00.000Z")
    });
    await expect(expired.readSummary(request)).resolves.toBeNull();
  });

  it("bounds generated summaries and rejects malformed persisted documents", async () => {
    const bounded = new CompanionCharacterMemoryAdapter({
      memory: memoryPort(document),
      scopeResolver: { resolve: async () => scope },
      consent: { hasActiveConsent: async () => true },
      now: () => new Date("2026-12-15T12:30:00.000Z"),
      maxSummaryCharacters: 100
    });
    const result = await bounded.readSummary(request);
    expect(result?.length).toBeLessThanOrEqual(100);
    const malformed = new CompanionCharacterMemoryAdapter({
      memory: memoryPort({ schemaVersion: 99 }),
      scopeResolver: { resolve: async () => scope },
      consent: { hasActiveConsent: async () => true }
    });
    await expect(malformed.readSummary(request)).rejects.toThrow(/document is invalid/);
  });

  it("does not read memory when persisted consent is absent", async () => {
    const memory = memoryPort(document);
    const consent = vi.fn(async () => false);
    const adapter = new CompanionCharacterMemoryAdapter({
      memory,
      scopeResolver: { resolve: async () => scope },
      consent: { hasActiveConsent: consent }
    });
    await expect(adapter.readSummary(request)).resolves.toBeNull();
    expect(consent).toHaveBeenCalledWith({
      tenantId: scope.tenantId,
      userId: scope.userId,
      characterId: scope.characterId,
      purpose: "memory_read"
    });
    expect(memory.read).not.toHaveBeenCalled();
  });

  it("rejects malformed caller context before resolving a scope", async () => {
    const resolve = vi.fn(async () => scope);
    const adapter = new CompanionCharacterMemoryAdapter({
      memory: memoryPort(document), scopeResolver: { resolve },
      consent: { hasActiveConsent: async () => true }
    });
    await expect(adapter.readSummary({ ...request, userId: "" })).rejects.toThrow();
    expect(resolve).not.toHaveBeenCalled();
  });
});
