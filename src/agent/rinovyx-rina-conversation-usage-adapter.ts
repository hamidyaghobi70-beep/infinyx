import type { RinovyxRinaConversationReservation, RinovyxRinaConversationUsageGuard } from "../core/rinovyx-rina-conversation-runtime.js";
import type { RinovyxMarketingUsageGuard } from "../core/rinovyx-marketing-language-provider.js";

/**
 * Adapts the durable AI provider ledger to Rina conversation accounting.
 * Conversation turns are deliberately billed under their own operation class,
 * never mislabeled as one-shot marketing.content_draft work.
 */
export function createRinovyxRinaConversationUsageAdapter(
  guard: RinovyxMarketingUsageGuard
): RinovyxRinaConversationUsageGuard {
  if (!guard || typeof guard.reserve !== "function") {
    throw new TypeError("A durable AI usage guard is required for Rina conversations.");
  }

  return Object.freeze({
    async reserve(input: Parameters<RinovyxRinaConversationUsageGuard["reserve"]>[0]) {
      const reservation = await guard.reserve({
        operationClass: "marketing.agent_conversation",
        requestFingerprint: input.requestFingerprint
      });
      if (!reservation) return null;

      if (reservation.maximumInputTokens < input.maximumInputTokens ||
          reservation.maximumOutputTokens < input.maximumOutputTokens) {
        await reservation.releaseBeforeDispatch(input.requestFingerprint);
        return null;
      }

      return Object.freeze({
        markDispatched: () => reservation.markDispatched(),
        settle: async (usage: Parameters<RinovyxRinaConversationReservation["settle"]>[0]) => (await reservation.settle({
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          providerRequestId: usage.requestId,
          evidenceHash: usage.evidenceHash
        })) === "SETTLED",
        markUnknownOutcome: () => reservation.markUnknownOutcome(),
        releaseBeforeDispatch: (evidenceHash: string) => reservation.releaseBeforeDispatch(evidenceHash)
      });
    }
  });
}
