import type { MemoryAddress } from "./contracts.js";

export type CompanionMemoryFactKind = "preference" | "goal" | "decision" | "context";

export interface CompanionMemoryFact {
  readonly id: string;
  readonly kind: CompanionMemoryFactKind;
  readonly content: string;
  readonly createdAt: string;
  readonly expiresAt: string | null;
}

export interface CompanionMemoryDocumentV1 {
  readonly schemaVersion: 1;
  readonly updatedAt: string;
  readonly facts: readonly CompanionMemoryFact[];
}

/**
 * Trusted scope assembled by the authenticated host after tenant membership
 * and principal verification. Never construct this object from request-body data.
 */
export interface TrustedCompanionMemoryScope {
  readonly tenantId: string;
  readonly userId: string;
  readonly characterId: "hamid" | "hana";
}

const FACT_KINDS = new Set<CompanionMemoryFactKind>(["preference", "goal", "decision", "context"]);
const MAX_FACTS = 40;
const MAX_CONTENT_LENGTH = 500;
const MAX_DOCUMENT_BYTES = 24_000;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u;
const SCOPE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/u;

/** Creates a collision-safe address with tenant, user and character isolation. */
export function createCompanionMemoryAddress(scope: TrustedCompanionMemoryScope): MemoryAddress {
  assertIdentifier(scope?.tenantId, "tenantId");
  assertIdentifier(scope?.userId, "userId");
  if (scope.characterId !== "hamid" && scope.characterId !== "hana") {
    throw new TypeError("A canonical companion character ID is required.");
  }
  return Object.freeze({
    // Scope identifiers are restricted to [A-Za-z0-9_-], so the delimiter cannot
    // occur inside a segment and the resulting namespace stays below GuardedMemoryPort's 128-char limit.
    namespace: `rcm|${scope.tenantId}|${scope.userId}|${scope.characterId}`,
    key: "profile:v1"
  });
}

/** Strictly validates the versioned, bounded memory document before persistence or use. */
export function parseCompanionMemoryDocument(value: unknown): CompanionMemoryDocumentV1 {
  if (!isRecord(value) || !hasExactKeys(value, ["schemaVersion", "updatedAt", "facts"]) ||
      value.schemaVersion !== 1 ||
      typeof value.updatedAt !== "string" || !isIsoDate(value.updatedAt) ||
      !Array.isArray(value.facts) || value.facts.length > MAX_FACTS) {
    throw new TypeError("Companion memory document is invalid.");
  }

  const facts = value.facts.map(parseFact);
  const ids = new Set<string>();
  for (const fact of facts) {
    if (ids.has(fact.id)) throw new TypeError("Companion memory fact IDs must be unique.");
    ids.add(fact.id);
  }

  const document = Object.freeze({
    schemaVersion: 1 as const,
    updatedAt: value.updatedAt,
    facts: Object.freeze(facts)
  });
  if (Buffer.byteLength(JSON.stringify(document), "utf8") > MAX_DOCUMENT_BYTES) {
    throw new RangeError("Companion memory document exceeds the size limit.");
  }
  return document;
}

function parseFact(value: unknown): CompanionMemoryFact {
  if (!isRecord(value) || !hasExactKeys(value, ["id", "kind", "content", "createdAt", "expiresAt"]) ||
      typeof value.id !== "string" || !ID_PATTERN.test(value.id) ||
      typeof value.kind !== "string" || !FACT_KINDS.has(value.kind as CompanionMemoryFactKind) ||
      typeof value.content !== "string" || value.content.trim().length === 0 ||
      value.content.length > MAX_CONTENT_LENGTH ||
      typeof value.createdAt !== "string" || !isIsoDate(value.createdAt) ||
      !(value.expiresAt === null || (typeof value.expiresAt === "string" && isIsoDate(value.expiresAt)))) {
    throw new TypeError("Companion memory fact is invalid.");
  }
  if (value.expiresAt !== null && Date.parse(value.expiresAt) < Date.parse(value.createdAt)) {
    throw new TypeError("Companion memory fact expiry cannot precede creation.");
  }
  return Object.freeze({
    id: value.id,
    kind: value.kind as CompanionMemoryFactKind,
    content: value.content,
    createdAt: value.createdAt,
    expiresAt: value.expiresAt
  });
}

function assertIdentifier(value: unknown, name: string): asserts value is string {
  if (typeof value !== "string" || !SCOPE_ID_PATTERN.test(value)) {
    throw new TypeError(`Trusted companion memory ${name} is invalid.`);
  }
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u.test(value)) return false;
  return Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === new Date(Date.parse(value)).toISOString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const allowed = [...expected].sort();
  return actual.length === allowed.length && actual.every((key, index) => key === allowed[index]);
}
