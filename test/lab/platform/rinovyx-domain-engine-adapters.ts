import { respondLocally } from "../../../src/core/rinovyx-companion/local-responder.js";
import { createRinovyxAcquisitionFollowUpPlan } from "../../../src/core/rinovyx-acquisition-follow-up-agent.js";
import { createRinovyxAnalyticsSummary } from "../../../src/core/rinovyx-analytics-agent.js";
import { RinovyxCompanionConversation } from "../../../src/core/rinovyx-companion/conversation.js";
import { buildRinovyxGrowthUrl, createRinovyxQrSvg, parseRinovyxGrowthTouch, recordRinovyxAttribution } from "../../../src/core/rinovyx-growth-engine.js";
import { createRinovyxMarketingDraft } from "../../../src/core/rinovyx-marketing-agent.js";
import { RinovyxLocalAgentOrchestrator } from "../../../src/core/rinovyx-local-agent-orchestrator.js";
import { createRinovyxSalesReplySuggestion } from "../../../src/core/rinovyx-sales-assistant.js";
import type { LabModuleAdapter } from "./module-graph.js";

const tenantId = "00000000-0000-4000-8000-000000000001";
const product = Object.freeze({
  storeName: "فروشگاه آزمایشگاه",
  businessDescription: "فروش محصولات خانگی",
  websiteUrl: "https://shop.rinovyx.ir/",
  productName: "محصول نمونه",
  productDescription: "توضیحات واقعی محصول نمونه.",
  productCategory: "لوازم خانه",
  priceMinorUnits: "120000",
  currencyCode: "IRR",
  channel: "instagram" as const
});

function adapter(
  id: string,
  capabilities: readonly string[],
  run: (context: Parameters<LabModuleAdapter["start"]>[0]) => Promise<void> | void
): LabModuleAdapter {
  const stateKey = `rinovyx.engine.${id}`;
  return Object.freeze({
    id,
    dependsOn: [],
    capabilities,
    start: async (context) => {
      if (context.signal.aborted) throw context.signal.reason ?? new Error("Engine lab startup cancelled.");
      await run(context);
      context.emit("engine.ready", { engine: id });
    },
    stop: async (context) => {
      context.state.delete(stateKey);
      context.emit("engine.stopped", { engine: id });
    }
  });
}

/** Adapters execute production implementations with deterministic synthetic inputs only. */
export function createRinovyxDomainEngineLabAdapters(): readonly LabModuleAdapter[] {
  return Object.freeze([
    adapter("companion-local-engine", ["companion-local-response"], (context) => {
      const hamid = respondLocally({ characterId: "hamid", message: "سلام" });
      const hana = respondLocally({ characterId: "hana", message: "سلام" });
      context.state.set("rinovyx.engine.companion-local-engine", Object.freeze({ hamid, hana }));
    }),
    adapter("companion-conversation-engine", ["companion-conversation"], async (context) => {
      const service = new RinovyxCompanionConversation({
        provider: {
          generate: async () => ({
            text: "پاسخ قطعی آزمایشگاه",
            inputTokens: 10,
            outputTokens: 6,
            providerModel: "deterministic-lab"
          })
        },
        budget: { maxEstimatedTurnCost: 1, estimateCost: () => 0 }
      });
      const result = await service.respond({
        characterId: "hamid",
        userId: "lab-user",
        conversationId: "lab-conversation",
        message: "سلام"
      });
      if (result.status !== "completed") throw new Error("Companion conversation engine lab probe failed.");
      context.state.set("rinovyx.engine.companion-conversation-engine", result);
    }),
    adapter("marketing-engine", ["marketing-draft", "marketing-review-gate"], (context) => {
      const result = createRinovyxMarketingDraft(product);
      if (result.campaignBrief.executionMode !== "manual_review_only") {
        throw new Error("Marketing engine exceeded its draft-only authority.");
      }
      context.state.set("rinovyx.engine.marketing-engine", result);
    }),
    adapter("sales-assistant-engine", ["sales-reply-draft"], (context) => {
      const result = createRinovyxSalesReplySuggestion({
        storeName: product.storeName,
        productName: product.productName,
        productDescription: product.productDescription,
        priceLabel: "120000 IRR",
        customerMessage: "قیمت این محصول چنده؟",
        tone: "friendly"
      });
      if (result.externalMessageSent) throw new Error("Sales assistant attempted an external side effect.");
      context.state.set("rinovyx.engine.sales-assistant-engine", result);
    }),
    adapter("local-agent-orchestrator", ["local-agent-dispatch"], (context) => {
      const result = new RinovyxLocalAgentOrchestrator().run({ agent: "marketing", context: product });
      context.state.set("rinovyx.engine.local-agent-orchestrator", result);
    }),
    adapter("analytics-engine", ["marketing-analytics", "read-only-insights"], (context) => {
      const result = createRinovyxAnalyticsSummary({
        leads: "20",
        customers: "8",
        orders: "5",
        revenueMinorUnits: "600000",
        currencyCode: "IRR"
      });
      if (result.mode !== "local_rules_no_external_ai" ||
          result.safetyNotes.length === 0) {
        throw new Error("Analytics engine lab probe did not preserve its read-only contract.");
      }
      context.state.set("rinovyx.engine.analytics-engine", result);
    }),
    adapter("acquisition-follow-up-engine", ["acquisition-follow-up-plan", "recovery-suggestion", "customer-recovery-suggestion"], (context) => {
      const result = createRinovyxAcquisitionFollowUpPlan({
        customerName: "مشتری غیرفعال آزمایشگاه",
        recordType: "customer",
        source: "instagram",
        createdAt: "2026-11-15T08:00:00.000Z",
        now: "2026-12-15T10:00:00.000Z",
        openFollowUpCount: 0,
        lastCompletedFollowUpAt: "2026-12-10T00:00:00.000Z",
        hasOrder: false
      });
      if (result.priority !== "high" ||
          result.suggestedTaskTitle !== "بازگرداندن مشتری غیرفعال" ||
          result.taskCreated || result.messageSent || !result.sellerApprovalRequired) {
        throw new Error("Customer recovery engine exceeded its suggestion-only authority.");
      }
      context.state.set("rinovyx.engine.acquisition-follow-up-engine", result);
    }),
    adapter("growth-engine", ["growth-attribution", "growth-qr"], (context) => {
      const code = "ABCDEFGHJKLMNPQR";
      const url = buildRinovyxGrowthUrl({
        tenantId,
        storeSlug: "lab-store",
        kind: "store",
        channel: "offline_qr"
      }, "https://rinovyx.ir", code);
      const touch = parseRinovyxGrowthTouch({
        eventId: "00000000-0000-4000-8000-000000000005",
        visitorKey: "a".repeat(64),
        tenantId,
        channel: "offline_qr",
        referralCode: code,
        occurredAt: new Date("2026-12-15T00:00:00.000Z")
      });
      const result = Object.freeze({
        attribution: recordRinovyxAttribution(null, touch),
        qrSvg: createRinovyxQrSvg(url)
      });
      context.state.set("rinovyx.engine.growth-engine", result);
    })
  ]);
}
