import { randomUUID } from "node:crypto";
import type { VersionedMemoryPort } from "./contracts.js";
import type {
  CompanionMemoryConsentReader,
  CompanionMemoryScopeResolver
} from "./companion-character-memory-adapter.js";
import type { RinovyxCompanionCharacterId } from "./rinovyx-companion/character-profile.js";

export type CompanionMemoryConsentAction = "granted" | "revoked";
export type CompanionMemoryConsentPurpose = "memory_read" | "memory_write";
export interface CompanionMemoryConsentEvent {
  readonly eventId: string;
  readonly action: CompanionMemoryConsentAction;
  readonly purpose: CompanionMemoryConsentPurpose;
  readonly recordedAt: string;
}
export interface CompanionMemoryConsentHistory {
  readonly schemaVersion: 1;
  readonly events: readonly CompanionMemoryConsentEvent[];
}
export interface CompanionMemoryConsentEvidenceVerifier {
  /** Verify a host-issued proof of an explicit user action; never trust a request-body boolean. */
  verify(input: {
    readonly tenantId: string;
    readonly userId: string;
    readonly characterId: RinovyxCompanionCharacterId;
    readonly action: CompanionMemoryConsentAction;
    readonly purpose: CompanionMemoryConsentPurpose;
    readonly evidence: unknown;
  }): Promise<boolean>;
}
export interface CompanionMemoryConsentStoreOptions {
  /** Must be the encrypted, guarded, versioned memory capability from the host composition root. */
  readonly memory: VersionedMemoryPort;
  readonly scopeResolver: CompanionMemoryScopeResolver;
  readonly evidenceVerifier: CompanionMemoryConsentEvidenceVerifier;
  readonly now?: () => Date;
  readonly createEventId?: () => string;
  readonly maxCasAttempts?: number;
}
export interface CompanionMemoryConsentCommand {
  readonly userId: string;
  readonly characterId: RinovyxCompanionCharacterId;
  readonly action: CompanionMemoryConsentAction;
  readonly purpose: CompanionMemoryConsentPurpose;
  /** Opaque evidence issued by the authenticated host after an explicit user interaction. */
  readonly evidence: unknown;
}
export interface CompanionMemoryConsentHistoryQuery {
  readonly userId: string;
  readonly characterId: RinovyxCompanionCharacterId;
}

/**
 * Durable, append-only consent ledger over encrypted + guarded versioned memory.
 * A full ledger fails closed instead of silently discarding prior consent history.
 */
export class VersionedCompanionMemoryConsentStore implements CompanionMemoryConsentReader {
  readonly #memory: VersionedMemoryPort;
  readonly #scopeResolver: CompanionMemoryScopeResolver;
  readonly #evidenceVerifier: CompanionMemoryConsentEvidenceVerifier;
  readonly #now: () => Date;
  readonly #createEventId: () => string;
  readonly #maxCasAttempts: number;

  constructor(options: CompanionMemoryConsentStoreOptions) {
    if (!options || !options.memory ||
        typeof options.memory.readVersioned !== "function" ||
        typeof options.memory.writeIf !== "function" ||
        typeof options.memory.deleteIf !== "function" ||
        !options.scopeResolver || typeof options.scopeResolver.resolve !== "function" ||
        !options.evidenceVerifier || typeof options.evidenceVerifier.verify !== "function") {
      throw new TypeError("Encrypted guarded versioned memory, trusted scope and evidence verification are required.");
    }
    const attempts = options.maxCasAttempts ?? 8;
    if (!Number.isSafeInteger(attempts) || attempts < 1 || attempts > 32) {
      throw new TypeError("maxCasAttempts must be an integer between 1 and 32.");
    }
    this.#memory = options.memory;
    this.#scopeResolver = options.scopeResolver;
    this.#evidenceVerifier = options.evidenceVerifier;
    this.#now = options.now ?? (() => new Date());
    this.#createEventId = options.createEventId ?? randomUUID;
    this.#maxCasAttempts = attempts;
    Object.freeze(this);
  }

  async hasActiveConsent(input: {
    readonly tenantId: string;
    readonly userId: string;
    readonly characterId: RinovyxCompanionCharacterId;
    readonly purpose: "memory_read" | "memory_write";
  }): Promise<boolean> {
    if (!input || (input.purpose !== "memory_read" && input.purpose !== "memory_write")) return false;
    const scope = await this.#resolveTrustedScope(input.userId, input.characterId, input.tenantId);
    const snapshot = await this.#memory.readVersioned(addressFor(scope));
    if (!snapshot.exists) return false;
    const ledger = parseHistory(snapshot.value);
    const relevant = ledger.events.filter(event => event.purpose === input.purpose);
    const latest = relevant.at(-1);
    return latest !== undefined && latest.action === "granted";
  }

  async record(input: CompanionMemoryConsentCommand): Promise<CompanionMemoryConsentEvent> {
    if (!input || (input.action !== "granted" && input.action !== "revoked") ||
        (input.characterId !== "hamid" && input.characterId !== "hana") ||
        (input.purpose !== "memory_read" && input.purpose !== "memory_write") ||
        typeof input.userId !== "string" || input.userId.length === 0) {
      throw new TypeError("A valid host-authorized companion consent command is required.");
    }
    const scope = await this.#resolveTrustedScope(input.userId, input.characterId);
    const verified = await this.#evidenceVerifier.verify({
      tenantId: scope.tenantId,
      userId: scope.userId,
      characterId: scope.characterId,
      action: input.action,
      purpose: input.purpose,
      evidence: input.evidence
    });
    if (verified !== true) throw new Error("Explicit companion memory consent evidence was not verified.");

    const timestamp = this.#now();
    if (!(timestamp instanceof Date) || !Number.isFinite(timestamp.getTime())) {
      throw new TypeError("Consent ledger clock returned an invalid date.");
    }
    const eventId = this.#createEventId();
    if (typeof eventId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/u.test(eventId)) {
      throw new TypeError("Consent event ID is invalid.");
    }
    const event = Object.freeze({
      eventId,
      action: input.action,
      purpose: input.purpose,
      recordedAt: timestamp.toISOString()
    });
    const address = addressFor(scope);

    for (let attempt = 0; attempt < this.#maxCasAttempts; attempt += 1) {
      const current = await this.#memory.readVersioned(address);
      const prior = current.exists ? parseHistory(current.value) : EMPTY_HISTORY;
      if (prior.events.length >= MAX_EVENTS) {
        throw new RangeError("Consent history is full; explicit archival approval is required.");
      }
      const next = Object.freeze({
        schemaVersion: 1 as const,
        events: Object.freeze([...prior.events, event])
      });
      const result = await this.#memory.writeIf(address, next, current.version);
      if (result.status === "written") return event;
    }
    throw new Error("Consent ledger changed concurrently; no consent event was recorded.");
  }

  async history(input: CompanionMemoryConsentHistoryQuery): Promise<CompanionMemoryConsentHistory> {
    if (!input || (input.characterId !== "hamid" && input.characterId !== "hana") ||
        typeof input.userId !== "string" || input.userId.length === 0) {
      throw new TypeError("A valid authenticated consent-history query is required.");
    }
    const scope = await this.#resolveTrustedScope(input.userId, input.characterId);
    const snapshot = await this.#memory.readVersioned(addressFor(scope));
    return snapshot.exists ? parseHistory(snapshot.value) : EMPTY_HISTORY;
  }

  async #resolveTrustedScope(
    userId: string,
    characterId: RinovyxCompanionCharacterId,
    expectedTenantId?: string
  ) {
    if (typeof userId !== "string" || userId.length === 0 ||
        (characterId !== "hamid" && characterId !== "hana")) {
      throw new TypeError("Authenticated user and canonical character identity are required.");
    }
    const scope = await this.#scopeResolver.resolve({ userId, characterId });
    if (!scope || scope.userId !== userId || scope.characterId !== characterId ||
        (expectedTenantId !== undefined && scope.tenantId !== expectedTenantId)) {
      throw new Error("Trusted consent scope could not be established.");
    }
    return scope;
  }
}

const MAX_EVENTS = 256;
const EMPTY_HISTORY: CompanionMemoryConsentHistory = Object.freeze({
  schemaVersion: 1,
  events: Object.freeze([])
});
function addressFor(scope: { readonly tenantId: string; readonly userId: string; readonly characterId: string }) {
  // Identifiers are already constrained by createCompanionMemoryAddress's canonical rules.
  return Object.freeze({
    namespace: `rcm-consent|${scope.tenantId}|${scope.userId}|${scope.characterId}`,
    key: "memory-read-consent:v1"
  });
}
function parseHistory(value: unknown): CompanionMemoryConsentHistory {
  if (!isRecord(value) || !hasExactKeys(value, ["schemaVersion", "events"]) ||
      value.schemaVersion !== 1 || !Array.isArray(value.events) || value.events.length > MAX_EVENTS) {
    throw new TypeError("Companion memory consent history is invalid.");
  }
  const ids = new Set<string>();
  const events = value.events.map((candidate): CompanionMemoryConsentEvent => {
    if (!isRecord(candidate) || !hasExactKeys(candidate, ["eventId", "action", "purpose", "recordedAt"]) ||
        typeof candidate.eventId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/u.test(candidate.eventId) ||
        (candidate.action !== "granted" && candidate.action !== "revoked") ||
        (candidate.purpose !== "memory_read" && candidate.purpose !== "memory_write") ||
        typeof candidate.recordedAt !== "string" || !isCanonicalUtc(candidate.recordedAt) ||
        ids.has(candidate.eventId)) {
      throw new TypeError("Companion memory consent event is invalid.");
    }
    ids.add(candidate.eventId);
    return Object.freeze({
      eventId: candidate.eventId,
      action: candidate.action,
      purpose: candidate.purpose,
      recordedAt: candidate.recordedAt
    });
  });
  return Object.freeze({ schemaVersion: 1, events: Object.freeze(events) });
}
function isCanonicalUtc(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const allowed = [...expected].sort();
  return actual.length === allowed.length && actual.every((key, index) => key === allowed[index]);
}
