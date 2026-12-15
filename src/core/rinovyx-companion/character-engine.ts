import {
  normalizeRinovyxCompanionCharacterId,
  type RinovyxCompanionCharacterId
} from "./character-profile.js";
import { RinovyxCompanionConversation } from "./conversation.js";
import type {
  RinovyxCompanionTurnRequest,
  RinovyxCompanionTurnResult
} from "./contracts.js";

export interface RinovyxCompanionCharacterPolicyRequest {
  readonly characterId: RinovyxCompanionCharacterId;
  readonly userId: string;
  readonly conversationId: string;
}

export interface RinovyxCompanionCharacterPolicyPort {
  /** Character-specific policy instance. Deny by default in production composition. */
  authorize(request: RinovyxCompanionCharacterPolicyRequest): Promise<boolean>;
}

export interface RinovyxCompanionCharacterMemoryPort {
  /** Read only; the caller must explicitly enable memory for this turn. */
  readSummary(input: {
    readonly characterId: RinovyxCompanionCharacterId;
    readonly userId: string;
    readonly conversationId: string;
  }): Promise<string | null>;
}

export interface RinovyxCompanionCharacterEngineOptions {
  readonly characterId: RinovyxCompanionCharacterId;
  readonly conversation: RinovyxCompanionConversation;
  readonly policy: RinovyxCompanionCharacterPolicyPort;
  readonly memory: RinovyxCompanionCharacterMemoryPort;
}

export type RinovyxCompanionCharacterEngineResult =
  | (RinovyxCompanionTurnResult & { readonly memoryUsed: boolean })
  | {
      readonly characterId: RinovyxCompanionCharacterId;
      readonly characterName: "حمید" | "هانا";
      readonly reply: string;
      readonly modelTier: null;
      readonly status: "policy_denied";
      readonly usageRecorded: false;
      readonly memoryUsed: false;
    };

/**
 * One isolated character runtime. A composition root must construct one instance
 * per character and inject separate conversation/provider, policy and memory ports.
 * This class never creates a provider, storage backend, or network connection.
 */
export class RinovyxCompanionCharacterEngine {
  readonly characterId: RinovyxCompanionCharacterId;
  readonly #conversation: RinovyxCompanionConversation;
  readonly #policy: RinovyxCompanionCharacterPolicyPort;
  readonly #memory: RinovyxCompanionCharacterMemoryPort;

  constructor(options: RinovyxCompanionCharacterEngineOptions) {
    if (!options || (options.characterId !== "hamid" && options.characterId !== "hana")) {
      throw new TypeError("A canonical companion character ID is required.");
    }
    if (!options.conversation || typeof options.conversation.respond !== "function" ||
        !options.policy || typeof options.policy.authorize !== "function" ||
        !options.memory || typeof options.memory.readSummary !== "function") {
      throw new TypeError("Independent conversation, policy and memory ports are required.");
    }
    this.characterId = options.characterId;
    this.#conversation = options.conversation;
    this.#policy = options.policy;
    this.#memory = options.memory;
    Object.freeze(this);
  }

  async respond(
    request: Omit<RinovyxCompanionTurnRequest, "characterId" | "memorySummary"> & {
      readonly characterId: RinovyxCompanionCharacterId;
    },
    options: { readonly memoryConsent: boolean }
  ): Promise<RinovyxCompanionCharacterEngineResult> {
    const requestedId = normalizeRinovyxCompanionCharacterId(request.characterId);
    if (requestedId !== this.characterId) {
      throw new TypeError("A companion engine cannot serve another character identity.");
    }
    if (typeof options?.memoryConsent !== "boolean") {
      throw new TypeError("Explicit memory consent is required.");
    }

    const allowed = await this.#policy.authorize({
      characterId: this.characterId,
      userId: request.userId,
      conversationId: request.conversationId
    }).catch(() => false);
    if (!allowed) {
      return {
        characterId: this.characterId,
        characterName: this.characterId === "hamid" ? "حمید" : "هانا",
        reply: "در حال حاضر اجازهٔ انجام این درخواست وجود ندارد.",
        modelTier: null,
        status: "policy_denied",
        usageRecorded: false,
        memoryUsed: false
      };
    }

    let memorySummary: string | null = null;
    if (options.memoryConsent) {
      try {
        memorySummary = await this.#memory.readSummary({
          characterId: this.characterId,
          userId: request.userId,
          conversationId: request.conversationId
        });
      } catch {
        // A memory outage must not bypass policy or prevent a memory-free turn.
        memorySummary = null;
      }
    }

    const result = await this.#conversation.respond({
      ...request,
      characterId: this.characterId,
      memorySummary
    });
    return Object.freeze({ ...result, memoryUsed: Boolean(memorySummary?.trim()) });
  }
}
