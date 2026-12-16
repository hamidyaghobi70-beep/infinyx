import type { IntelligenceAgentInvocation, IntelligenceAgentPort } from "./intelligence-core.js";
import { respondLocally } from "./rinovyx-companion/local-responder.js";
import { normalizeRinovyxCompanionCharacterId, type RinovyxCompanionCharacterInput } from "./rinovyx-companion/character-profile.js";
import { createRinovyxAcquisitionFollowUpPlan } from "./rinovyx-acquisition-follow-up-agent.js";
import { createRinovyxAnalyticsSummary } from "./rinovyx-analytics-agent.js";
import { createRinovyxQrSvg, createRinovyxQrPayload } from "./rinovyx-growth-engine.js";
import { createRinovyxMarketingDraft, type RinovyxMarketingProductContext } from "./rinovyx-marketing-agent.js";
import { createRinovyxSalesReplySuggestion } from "./rinovyx-sales-assistant.js";
import { RinovyxCompanionConversation } from "./rinovyx-companion/conversation.js";
import { RinovyxCompanionCharacterEngine } from "./rinovyx-companion/character-engine.js";
import { RinovyxLocalAgentOrchestrator } from "./rinovyx-local-agent-orchestrator.js";

type Input = Readonly<Record<string, unknown>>;
const string = (input: Input, key: string, maximum = 1000): string => {
  const value = input[key];
  if (typeof value !== "string" || value.length > maximum || Array.from(value).some((character) => { const code = character.codePointAt(0) ?? 0; return code <= 31 || (code >= 127 && code <= 159); })) {
    throw new TypeError(`Invalid intelligence input: ${key}`);
  }
  return value;
};
const nullableString = (input: Input, key: string, maximum = 1000): string | null => {
  const value = input[key];
  if (value === null) return null;
  return string(input, key, maximum);
};
const integer = (input: Input, key: string, min = 0, max = 100): number => {
  const value = input[key];
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new TypeError(`Invalid intelligence input: ${key}`);
  }
  return value;
};
const boolean = (input: Input, key: string): boolean => {
  const value = input[key];
  if (typeof value !== "boolean") throw new TypeError(`Invalid intelligence input: ${key}`);
  return value;
};
function port(
  id: string,
  capabilities: readonly string[],
  execute: (invocation: IntelligenceAgentInvocation) => unknown | Promise<unknown>
): IntelligenceAgentPort {
  return Object.freeze({ id, capabilities: Object.freeze([...capabilities]), execute: async (invocation: IntelligenceAgentInvocation) => execute(invocation) });
}
function marketingContext(input: Input): RinovyxMarketingProductContext {
  const channel = string(input, "channel", 16);
  if (!(["instagram", "website", "referral", "offline"] as readonly string[]).includes(channel)) throw new TypeError("Invalid marketing channel.");
  const character = input.character === undefined ? undefined : string(input, "character", 16);
  if (character !== undefined && !["hamid", "hana", "ario", "rina"].includes(character)) throw new TypeError("Invalid marketing character.");
  return {
    storeName: string(input, "storeName", 160),
    businessDescription: nullableString(input, "businessDescription", 500),
    websiteUrl: nullableString(input, "websiteUrl", 500),
    productName: string(input, "productName", 160),
    productDescription: nullableString(input, "productDescription", 1000),
    productCategory: nullableString(input, "productCategory", 80),
    priceMinorUnits: string(input, "priceMinorUnits", 24),
    currencyCode: nullableString(input, "currencyCode", 12),
    channel: channel as RinovyxMarketingProductContext["channel"],
    ...(character === undefined ? {} : { character: character as NonNullable<RinovyxMarketingProductContext["character"]> })
  };
}

export interface RinovyxIntelligenceAgentPortOptions {
  /** Injected by an approved host composition root; never created with a network provider here. */
  /** Preferred: two independently configured character runtimes. */
  readonly companionEngines?: Readonly<Record<"hamid" | "hana", RinovyxCompanionCharacterEngine>>;
  /** Legacy compatibility path; do not use for a production dual-character composition. */
  readonly companionConversation?: RinovyxCompanionConversation;
}

/** Production-engine adapters for the policy-gated Central Intelligence Core. */
export function createRinovyxIntelligenceAgentPorts(
  options: RinovyxIntelligenceAgentPortOptions = {}
): readonly IntelligenceAgentPort[] {
  if (options.companionEngines && options.companionConversation) {
    throw new TypeError("Configure either isolated companionEngines or the legacy conversation adapter, not both.");
  }
  if (options.companionEngines &&
      (options.companionEngines.hamid.characterId !== "hamid" || options.companionEngines.hana.characterId !== "hana" ||
       options.companionEngines.hamid === options.companionEngines.hana)) {
    throw new TypeError("Hamid and Hana require distinct character engine instances.");
  }
  const ports: IntelligenceAgentPort[] = [
    port("companion-local", ["companion-local-response"], ({ input }) => {
      const characterId = normalizeRinovyxCompanionCharacterId(string(input, "characterId", 8) as RinovyxCompanionCharacterInput);
      return respondLocally({ characterId, message: string(input, "message", 4000) });
    }),
    port("marketing-agent", ["marketing-draft"], ({ input }) => {
      const draft = createRinovyxMarketingDraft(marketingContext(input));
      if (draft.campaignBrief.executionMode !== "manual_review_only") throw new Error("Marketing execution policy violated.");
      return draft;
    }),
    port("sales-assistant", ["sales-reply-draft"], ({ input }) => {
      const tone = string(input, "tone", 16);
      if (!(["professional", "friendly", "concise"] as readonly string[]).includes(tone)) throw new TypeError("Invalid sales tone.");
      const result = createRinovyxSalesReplySuggestion({
        storeName: string(input, "storeName", 160),
        productName: string(input, "productName", 160),
        productDescription: nullableString(input, "productDescription", 700),
        priceLabel: nullableString(input, "priceLabel", 80),
        customerMessage: nullableString(input, "customerMessage", 1200),
        tone: tone as "professional" | "friendly" | "concise"
      });
      if (result.externalMessageSent) throw new Error("Sales assistant side-effect policy violated.");
      return result;
    }),
    port("analytics-agent", ["marketing-analytics", "read-only-insights"], ({ input }) =>
      createRinovyxAnalyticsSummary({
        leads: string(input, "leads", 18),
        customers: string(input, "customers", 18),
        orders: string(input, "orders", 18),
        revenueMinorUnits: string(input, "revenueMinorUnits", 24),
        currencyCode: string(input, "currencyCode", 3)
      })
    ),
    port("acquisition-follow-up", ["acquisition-follow-up-plan", "customer-recovery-suggestion"], ({ input }) => {
      const recordType = string(input, "recordType", 8);
      if (recordType !== "lead" && recordType !== "customer") throw new TypeError("Invalid acquisition record type.");
      const source = string(input, "source", 16);
      if (!(["manual", "instagram", "website", "referral", "other", "unknown"] as readonly string[]).includes(source)) throw new TypeError("Invalid acquisition source.");
      const result = createRinovyxAcquisitionFollowUpPlan({
        customerName: string(input, "customerName", 160),
        recordType,
        source: source as "manual" | "instagram" | "website" | "referral" | "other" | "unknown",
        createdAt: string(input, "createdAt", 40),
        now: string(input, "now", 40),
        openFollowUpCount: integer(input, "openFollowUpCount", 0, 100),
        lastCompletedFollowUpAt: nullableString(input, "lastCompletedFollowUpAt", 40),
        hasOrder: boolean(input, "hasOrder")
      });
      if (result.taskCreated || result.messageSent || !result.sellerApprovalRequired) {
        throw new Error("Acquisition follow-up side-effect policy violated.");
      }
      return result;
    }),
    port("growth-engine", ["growth-qr-payload", "growth-qr-svg"], ({ input }) => {
      const payload = createRinovyxQrPayload(string(input, "url", 2048));
      return Object.freeze({ payload, svg: createRinovyxQrSvg(payload.value) });
    }),
    port("local-agent-orchestrator", ["marketing-orchestration"], ({ input }) => {
      const result = new RinovyxLocalAgentOrchestrator().run({
        agent: "marketing",
        context: marketingContext(input)
      });
      if (result.campaignBrief.executionMode !== "manual_review_only") {
        throw new Error("Local orchestration execution policy violated.");
      }
      return result;
    })
  ];
  if (options.companionEngines) {
    ports.push(port("companion-conversation", ["companion-conversation"], async ({ input, principalId }) => {
      const characterId = normalizeRinovyxCompanionCharacterId(string(input, "characterId", 8) as RinovyxCompanionCharacterInput);
      const memoryConsent = boolean(input, "memoryConsent");
      return options.companionEngines![characterId].respond({
        characterId,
        userId: principalId,
        conversationId: string(input, "conversationId", 128),
        message: string(input, "message", 4000)
      }, { memoryConsent });
    }));
  } else if (options.companionConversation) {
    ports.push(port("companion-conversation", ["companion-conversation"], async ({ input, principalId }) => {
      const characterId = normalizeRinovyxCompanionCharacterId(string(input, "characterId", 8) as RinovyxCompanionCharacterInput);
      return options.companionConversation!.respond({
        characterId,
        userId: principalId,
        conversationId: string(input, "conversationId", 128),
        message: string(input, "message", 4000)
      });
    }));
  }
  return Object.freeze(ports);
}
