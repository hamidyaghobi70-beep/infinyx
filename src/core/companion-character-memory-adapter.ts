import type { MemoryPort } from "./contracts.js";
import {
  createCompanionMemoryAddress,
  parseCompanionMemoryDocument,
  type TrustedCompanionMemoryScope
} from "./companion-memory-document.js";
import type { RinovyxCompanionCharacterId } from "./rinovyx-companion/character-profile.js";

export interface CompanionMemoryScopeResolver {
  /** Resolve only from authenticated host state; never trust request-body tenant IDs. */
  resolve(input: {
    readonly userId: string;
    readonly characterId: RinovyxCompanionCharacterId;
  }): Promise<TrustedCompanionMemoryScope | null>;
}

export interface CompanionMemoryConsentReader {
  /** Consent is checked against verified host scope; request-body booleans are not consent records. */
  hasActiveConsent(input: {
    readonly tenantId: string;
    readonly userId: string;
    readonly characterId: RinovyxCompanionCharacterId;
    readonly purpose: "memory_read";
  }): Promise<boolean>;
}

export interface CompanionMemorySummaryReader {
  readSummary(input: {
    readonly characterId: RinovyxCompanionCharacterId;
    readonly userId: string;
    readonly conversationId: string;
  }): Promise<string | null>;
}

export interface CompanionCharacterMemoryAdapterOptions {
  /** Must be the GuardedMemoryPort, already bound to the verified tenant and character module. */
  readonly memory: MemoryPort;
  readonly scopeResolver: CompanionMemoryScopeResolver;
  readonly consent: CompanionMemoryConsentReader;
  readonly now?: () => Date;
  readonly maxSummaryCharacters?: number;
}

const LABELS = Object.freeze({
  preference: "ترجیح",
  goal: "هدف",
  decision: "تصمیم",
  context: "زمینه"
});

/**
 * Read-only bridge from encrypted, guarded memory documents to character summaries.
 * It performs deterministic local extraction only; no model, network or write path.
 */
export class CompanionCharacterMemoryAdapter implements CompanionMemorySummaryReader {
  readonly #memory: MemoryPort;
  readonly #scopeResolver: CompanionMemoryScopeResolver;
  readonly #consent: CompanionMemoryConsentReader;
  readonly #now: () => Date;
  readonly #maxSummaryCharacters: number;

  constructor(options: CompanionCharacterMemoryAdapterOptions) {
    if (!options || !options.memory || typeof options.memory.read !== "function" ||
        !options.scopeResolver || typeof options.scopeResolver.resolve !== "function" ||
        !options.consent || typeof options.consent.hasActiveConsent !== "function") {
      throw new TypeError("Guarded memory and a trusted scope resolver are required.");
    }
    const max = options.maxSummaryCharacters ?? 4_000;
    if (!Number.isSafeInteger(max) || max < 100 || max > 12_000) {
      throw new TypeError("maxSummaryCharacters must be an integer between 100 and 12000.");
    }
    this.#memory = options.memory;
    this.#scopeResolver = options.scopeResolver;
    this.#consent = options.consent;
    this.#now = options.now ?? (() => new Date());
    this.#maxSummaryCharacters = max;
    Object.freeze(this);
  }

  async readSummary(input: {
    readonly characterId: RinovyxCompanionCharacterId;
    readonly userId: string;
    readonly conversationId: string;
  }): Promise<string | null> {
    if (!input || (input.characterId !== "hamid" && input.characterId !== "hana") ||
        typeof input.userId !== "string" || input.userId.length === 0 ||
        typeof input.conversationId !== "string" || input.conversationId.length === 0) {
      throw new TypeError("A valid authenticated companion memory request is required.");
    }
    const scope = await this.#scopeResolver.resolve({
      userId: input.userId,
      characterId: input.characterId
    });
    if (!scope || scope.userId !== input.userId || scope.characterId !== input.characterId) {
      throw new Error("Trusted companion memory scope could not be established.");
    }

    const consented = await this.#consent.hasActiveConsent({
      tenantId: scope.tenantId,
      userId: scope.userId,
      characterId: scope.characterId,
      purpose: "memory_read"
    });
    if (consented !== true) return null;

    const stored = await this.#memory.read(createCompanionMemoryAddress(scope));
    if (stored === null) return null;
    const document = parseCompanionMemoryDocument(stored);
    const now = this.#now().getTime();
    if (!Number.isFinite(now)) throw new TypeError("Memory adapter clock returned an invalid date.");

    const activeFacts = document.facts.filter(fact =>
      fact.expiresAt === null || Date.parse(fact.expiresAt) > now
    );
    if (activeFacts.length === 0) return null;

    const summary = activeFacts.map(fact => `- ${LABELS[fact.kind]}: ${fact.content}`).join("\n");
    if (summary.length <= this.#maxSummaryCharacters) return summary;
    return summary.slice(0, this.#maxSummaryCharacters);
  }
}
