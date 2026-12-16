import type { RinovyxCompanionCharacterId, RinovyxCompanionCharacterInput } from "./character-profile.js";

export type RinovyxCompanionMessageRole = "user" | "assistant";

export interface RinovyxCompanionMessage {
  readonly role: RinovyxCompanionMessageRole;
  readonly content: string;
}

export interface RinovyxCompanionTurnRequest {
  readonly characterId: RinovyxCompanionCharacterInput;
  readonly conversationId: string;
  readonly userId: string;
  readonly message: string;
  readonly recentHistory?: readonly RinovyxCompanionMessage[];
  /** A compact summary may be supplied only when the customer has enabled memory. */
  readonly memorySummary?: string | null;
}

export type RinovyxModelTier = "efficient" | "advanced";

export interface RinovyxModelRequest {
  readonly modelTier: RinovyxModelTier;
  readonly systemInstruction: string;
  readonly messages: readonly RinovyxCompanionMessage[];
  readonly maxOutputTokens: number;
}

export interface RinovyxModelResponse {
  readonly text: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly providerModel: string;
}

export interface RinovyxCompanionModelProvider {
  generate(request: RinovyxModelRequest): Promise<RinovyxModelResponse>;
}

export interface RinovyxCompanionUsageEvent {
  readonly userId: string;
  readonly conversationId: string;
  readonly characterId: RinovyxCompanionCharacterId;
  readonly modelTier: RinovyxModelTier;
  readonly providerModel: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly occurredAt: string;
}

export interface RinovyxCompanionUsageSink {
  record(event: RinovyxCompanionUsageEvent): Promise<void>;
}

export interface RinovyxCompanionTurnResult {
  readonly characterId: RinovyxCompanionCharacterId;
  readonly characterName: "حمید" | "هانا";
  readonly reply: string;
  readonly modelTier: RinovyxModelTier | null;
  readonly status: "completed" | "provider_unavailable" | "budget_protected";
  readonly usageRecorded: boolean;
}
