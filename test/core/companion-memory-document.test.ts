import { describe, expect, it } from "vitest";
import {
  createCompanionMemoryAddress,
  parseCompanionMemoryDocument
} from "../../src/core/companion-memory-document.js";

const scope = { tenantId: "tenant-1", userId: "user-1", characterId: "hamid" as const };
const validDocument = {
  schemaVersion: 1,
  updatedAt: "2026-12-15T12:00:00.000Z",
  facts: [{
    id: "fact-1",
    kind: "preference",
    content: "Prefers concise Persian explanations.",
    createdAt: "2026-12-15T11:00:00.000Z",
    expiresAt: null
  }]
};

describe("companion memory document boundary", () => {
  it("isolates memory by tenant, user and canonical character", () => {
    const hamid = createCompanionMemoryAddress(scope);
    expect(hamid).not.toEqual(createCompanionMemoryAddress({ ...scope, characterId: "hana" }));
    expect(hamid).not.toEqual(createCompanionMemoryAddress({ ...scope, userId: "user-2" }));
    expect(hamid).not.toEqual(createCompanionMemoryAddress({ ...scope, tenantId: "tenant-2" }));
  });

  it("uses collision-safe namespace encoding", () => {
    const left = createCompanionMemoryAddress({ tenantId: "ab", userId: "c", characterId: "hamid" });
    const right = createCompanionMemoryAddress({ tenantId: "a", userId: "bc", characterId: "hamid" });
    expect(left.namespace).not.toBe(right.namespace);
    const maximum = createCompanionMemoryAddress({
      tenantId: "t".repeat(48), userId: "u".repeat(48), characterId: "hana"
    });
    expect(maximum.namespace.length).toBeLessThanOrEqual(128);
  });

  it("accepts and freezes a valid bounded document", () => {
    const parsed = parseCompanionMemoryDocument(validDocument);
    expect(parsed).toEqual(validDocument);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.facts)).toBe(true);
    expect(Object.isFrozen(parsed.facts[0])).toBe(true);
  });

  it("rejects unknown schema versions, extra fact kinds and duplicate IDs", () => {
    expect(() => parseCompanionMemoryDocument({ ...validDocument, schemaVersion: 2 })).toThrow();
    expect(() => parseCompanionMemoryDocument({
      ...validDocument, facts: [{ ...validDocument.facts[0], kind: "credential" }]
    })).toThrow();
    expect(() => parseCompanionMemoryDocument({
      ...validDocument, facts: [validDocument.facts[0], validDocument.facts[0]]
    })).toThrow(/unique/);
  });

  it("rejects oversized content, invalid dates and excessive fact counts", () => {
    expect(() => parseCompanionMemoryDocument({
      ...validDocument, facts: [{ ...validDocument.facts[0], content: "x".repeat(501) }]
    })).toThrow();
    expect(() => parseCompanionMemoryDocument({
      ...validDocument, facts: [{ ...validDocument.facts[0], unexpected: "secret" }]
    })).toThrow();
    expect(() => parseCompanionMemoryDocument({
      ...validDocument, updatedAt: "yesterday"
    })).toThrow();
    expect(() => parseCompanionMemoryDocument({
      ...validDocument, updatedAt: "2026-02-30T12:00:00.000Z"
    })).toThrow();
    expect(() => parseCompanionMemoryDocument({
      ...validDocument, updatedAt: "2026-12-15T12:00:00Z"
    })).toThrow();
    expect(() => parseCompanionMemoryDocument({
      ...validDocument, updatedAt: "2026-12-15T12:00:00+03:30"
    })).toThrow();
    expect(() => parseCompanionMemoryDocument({
      ...validDocument, unexpected: true
    })).toThrow();
    expect(() => parseCompanionMemoryDocument({
      ...validDocument, facts: Array.from({ length: 41 }, (_, i) => ({
        ...validDocument.facts[0], id: `fact-${i}`
      }))
    })).toThrow();
  });

  it("rejects invalid scope and noncanonical character IDs", () => {
    expect(() => createCompanionMemoryAddress({ ...scope, userId: "../user" })).toThrow();
    expect(() => createCompanionMemoryAddress({ ...scope, characterId: "rina" as "hamid" })).toThrow();
  });

  it("rejects expiry earlier than fact creation", () => {
    expect(() => parseCompanionMemoryDocument({
      ...validDocument,
      facts: [{ ...validDocument.facts[0], expiresAt: "2026-12-14T11:00:00.000Z" }]
    })).toThrow(/expiry/);
  });
});
