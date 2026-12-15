import { describe, expect, it } from "vitest";
import { respondLocally } from "../../src/core/rinovyx-companion/local-responder.js";
import { createRinovyxAcquisitionFollowUpPlan } from "../../src/core/rinovyx-acquisition-follow-up-agent.js";
import { createRinovyxAnalyticsSummary } from "../../src/core/rinovyx-analytics-agent.js";
import { RinovyxCompanionConversation } from "../../src/core/rinovyx-companion/conversation.js";

import { buildRinovyxGrowthUrl, createRinovyxQrSvg, parseRinovyxGrowthTouch, recordRinovyxAttribution } from "../../src/core/rinovyx-growth-engine.js";
import { createRinovyxMarketingDraft } from "../../src/core/rinovyx-marketing-agent.js";
import { createRinovyxSalesReplySuggestion } from "../../src/core/rinovyx-sales-assistant.js";
import { RinovyxLocalAgentOrchestrator } from "../../src/core/rinovyx-local-agent-orchestrator.js";
import { createRinovyxDomainEngineLabAdapters } from "./platform/rinovyx-domain-engine-adapters.js";
import { LabSystemHarness } from "./platform/module-graph.js";
import { createRinovyxProductionLab, RINOVYX_LAB_INTEGRATION_GAPS } from "./platform/rinovyx-production-lab.js";

const tenantId = "00000000-0000-4000-8000-000000000001";
const product = {
  storeName: "فروشگاه آزمایشگاه",
  businessDescription: "فروش محصولات خانگی",
  websiteUrl: "https://shop.rinovyx.ir/",
  productName: "محصول نمونه",
  productDescription: "توضیحات واقعی محصول نمونه.",
  productCategory: "لوازم خانه",
  priceMinorUnits: "120000",
  currencyCode: "IRR",
  channel: "instagram" as const
};

describe("production RINOVYX domain engines in the local lab", () => {
  it("boots one unified lab composition with CoreEngine and every discovered domain engine", async () => {
    const lab = createRinovyxProductionLab();
    expect(lab.engineIds).toHaveLength(9);
    expect(lab.engineIds).toContain("analytics-engine");
    expect(lab.engineIds).toContain("acquisition-follow-up-engine");
    expect(lab.integrationGaps).toHaveLength(0);
    expect(lab.companionEngines.hamid).not.toBe(lab.companionEngines.hana);
    expect(lab.companionEngines.hamid.characterId).toBe("hamid");
    expect(lab.companionEngines.hana.characterId).toBe("hana");
    const started = await lab.harness.start();
    expect(started.startedModules).toEqual(lab.engineIds);
    expect(lab.core.state).toBe("running");
    expect(lab.core.getModules().map((module) => module.id)).toEqual(["agent", "intelligence-core"]);
    expect(lab.intelligenceCore.registeredAgents.map((agent) => agent.id)).toEqual([
      "general-agent", "companion-local", "marketing-agent", "sales-assistant",
      "analytics-agent", "acquisition-follow-up", "growth-engine",
      "local-agent-orchestrator", "companion-conversation"
    ]);
    await expect(lab.intelligenceCore.execute({
      requestId: "intelligence-lab-task",
      principalId: "lab-principal",
      tenantId,
      agentId: "general-agent",
      capability: "general-task-execution",
      input: { prompt: "Run through Central Intelligence Core." }
    })).resolves.toMatchObject({
      status: "completed",
      agentId: "general-agent",
      result: { status: "completed", output: "deterministic local lab response" }
    });

    await expect(lab.agent.execute({
      taskId: "unified-rinovyx-lab",
      prompt: "Run the deterministic local model path."
    })).resolves.toMatchObject({
      status: "completed",
      output: "deterministic local lab response"
    });
    const stopped = await lab.harness.stop();
    expect(stopped.stoppedModules).toEqual([...lab.engineIds].reverse());
    expect(lab.core.state).toBe("stopped");
  });

  it("dispatches every registered production domain port through the same authorization gate", async () => {
    const lab = createRinovyxProductionLab();
    await lab.harness.start();
    const common = { principalId: "lab-principal", tenantId };
    const cases = [
      { agentId: "companion-local", capability: "companion-local-response", input: { characterId: "hamid", message: "سلام" } },
      { agentId: "marketing-agent", capability: "marketing-draft", input: { ...product, businessDescription: product.businessDescription, websiteUrl: product.websiteUrl, productCategory: product.productCategory } },
      { agentId: "sales-assistant", capability: "sales-reply-draft", input: { storeName: product.storeName, productName: product.productName, productDescription: product.productDescription, priceLabel: "120000 IRR", customerMessage: "قیمت چنده؟", tone: "friendly" } },
      { agentId: "analytics-agent", capability: "marketing-analytics", input: { leads: "20", customers: "8", orders: "5", revenueMinorUnits: "600000", currencyCode: "IRR" } },
      { agentId: "acquisition-follow-up", capability: "acquisition-follow-up-plan", input: { customerName: "مخاطب آزمایشگاه", recordType: "lead", source: "instagram", createdAt: "2026-12-15T08:00:00.000Z", now: "2026-12-15T10:00:00.000Z", openFollowUpCount: 0, lastCompletedFollowUpAt: null, hasOrder: false } },
      { agentId: "growth-engine", capability: "growth-qr-svg", input: { url: "https://rinovyx.ir/" } },
      { agentId: "local-agent-orchestrator", capability: "marketing-orchestration", input: product },
      { agentId: "companion-conversation", capability: "companion-conversation", input: { characterId: "hana", conversationId: "lab-conversation-central", message: "سلام", memoryConsent: false } }
    ] as const;
    for (const [index, item] of cases.entries()) {
      await expect(lab.intelligenceCore.execute({
        requestId: `domain-port-${index}`,
        ...common,
        ...item
      })).resolves.toMatchObject({ status: "completed", agentId: item.agentId });
    }
    await expect(lab.intelligenceCore.execute({
      requestId: "wrong-capability",
      ...common,
      agentId: "analytics-agent",
      capability: "marketing-draft",
      input: { leads: "1", customers: "1", orders: "1", revenueMinorUnits: "1", currencyCode: "IRR" }
    })).resolves.toMatchObject({ status: "unavailable", reason: "capability_missing" });
    await lab.harness.stop();
  });


  it("routes Hamid and Hana requests to their own engine instances through Intelligence Core", async () => {
    const lab = createRinovyxProductionLab();
    await lab.harness.start();
    for (const [characterId, expectedName] of [["hamid", "حمید"], ["hana", "هانا"]] as const) {
      await expect(lab.intelligenceCore.execute({
        requestId: `isolated-${characterId}`,
        principalId: "lab-principal",
        tenantId,
        agentId: "companion-conversation",
        capability: "companion-conversation",
        input: {
          characterId,
          conversationId: `conversation-${characterId}`,
          message: "سلام",
          memoryConsent: false
        }
      })).resolves.toMatchObject({
        status: "completed",
        result: {
          characterId,
          characterName: expectedName,
          status: "completed",
          memoryUsed: false
        }
      });
    }
    await lab.harness.stop();
  });

  it("confirms all companion identities are canonical in the lab composition", () => {
    expect(RINOVYX_LAB_INTEGRATION_GAPS).toHaveLength(0);
  });

  it("fails closed when the Intelligence Core authorization port denies access", async () => {
    const lab = createRinovyxProductionLab({ authorization: { authorize: async () => false } });
    await lab.harness.start();
    await expect(lab.intelligenceCore.execute({
      requestId: "denied-intelligence-task",
      principalId: "lab-principal",
      tenantId,
      agentId: "general-agent",
      capability: "general-task-execution",
      input: { prompt: "This must not execute." }
    })).resolves.toEqual({
      status: "denied",
      requestId: "denied-intelligence-task",
      reason: "authorization_denied"
    });
    await lab.harness.stop();
  });


  it("denies cross-tenant dispatch even when the principal is otherwise valid", async () => {
    const otherTenantId = "00000000-0000-4000-8000-000000000002";
    let authorizedTenant = "";
    const lab = createRinovyxProductionLab({
      authorization: {
        authorize: async (request) => {
          authorizedTenant = request.tenantId;
          return request.tenantId === tenantId;
        }
      }
    });
    await lab.harness.start();
    await expect(lab.intelligenceCore.execute({
      requestId: "cross-tenant-denial",
      principalId: "lab-principal",
      tenantId: otherTenantId,
      agentId: "analytics-agent",
      capability: "marketing-analytics",
      input: { leads: "2", customers: "1", orders: "1", revenueMinorUnits: "10", currencyCode: "IRR" }
    })).resolves.toMatchObject({ status: "denied", reason: "authorization_denied" });
    expect(authorizedTenant).toBe(otherTenantId);
    await lab.harness.stop();
  });

  it("cancels a dispatch while authorization is pending", async () => {
    let signalAuthorizationStarted!: () => void;
    const authorizationStarted = new Promise<void>((resolve) => {
      signalAuthorizationStarted = resolve;
    });
    const lab = createRinovyxProductionLab({
      authorization: {
        authorize: async (request) => {
          signalAuthorizationStarted();
          await new Promise<void>((resolve) => {
            if (request.signal.aborted) resolve();
            else request.signal.addEventListener("abort", () => resolve(), { once: true });
          });
          return true;
        }
      }
    });
    await lab.harness.start();
    const controller = new AbortController();
    const pending = lab.intelligenceCore.execute({
      requestId: "cancel-during-authorization",
      principalId: "lab-principal",
      tenantId,
      agentId: "analytics-agent",
      capability: "marketing-analytics",
      input: { leads: "2", customers: "1", orders: "1", revenueMinorUnits: "10", currencyCode: "IRR" },
      signal: controller.signal
    });
    await authorizationStarted;
    controller.abort();
    await expect(pending).resolves.toMatchObject({ status: "cancelled" });
    await lab.harness.stop();
  });

  it("rejects nested payloads and unknown agent IDs before dispatch", async () => {
    const lab = createRinovyxProductionLab();
    await lab.harness.start();
    await expect(lab.intelligenceCore.execute({
      requestId: "nested-payload-rejected",
      principalId: "lab-principal",
      tenantId,
      agentId: "analytics-agent",
      capability: "marketing-analytics",
      input: { nested: { untrusted: true } }
    })).resolves.toMatchObject({ status: "failed", reason: "agent_execution_failed" });
    await expect(lab.intelligenceCore.execute({
      requestId: "unknown-agent-rejected",
      principalId: "lab-principal",
      tenantId,
      agentId: "missing-agent",
      capability: "missing-capability",
      input: {}
    })).resolves.toMatchObject({ status: "unavailable", reason: "agent_missing" });
    await lab.harness.stop();
  });

  it("registers and starts every discovered production domain engine as a real lab adapter", async () => {
    const harness = new LabSystemHarness();
    const adapters = createRinovyxDomainEngineLabAdapters();
    for (const engine of adapters) harness.register(engine);
    const started = await harness.start();
    expect(started.startedModules).toEqual(adapters.map((engine) => engine.id));
    expect(started.plan.capabilities).toContain("marketing-draft");
    expect(started.plan.capabilities).toContain("growth-attribution");
    expect(started.plan.capabilities).toContain("companion-conversation");
    const stopped = await harness.stop();
    expect(started.plan.capabilities).toContain("recovery-suggestion");
    expect(stopped.stoppedModules).toEqual([...adapters].map((engine) => engine.id).reverse());
  });

  it("executes the real local companion responder with isolated character selection", () => {
    const first = respondLocally({ characterId: "ario", message: "سلام" });
    const second = respondLocally({ characterId: "rina", message: "سلام" });
    expect(first.intent).toBe("greeting");
    expect(second.intent).toBe("greeting");
    expect(first.reply).not.toBe(second.reply);
  });

  it("runs the real companion conversation engine with an injected deterministic provider", async () => {
    const service = new RinovyxCompanionConversation({
      provider: {
        generate: async () => ({
          text: "پاسخ محلی آزمایشگاه",
          inputTokens: 12,
          outputTokens: 8,
          providerModel: "deterministic-lab"
        })
      },
      budget: { maxEstimatedTurnCost: 1, estimateCost: () => 0 }
    });
    const result = await service.respond({
      characterId: "ario",
      userId: "lab-user",
      conversationId: "lab-conversation",
      message: "سلام"
    });
    expect(result.status).toBe("completed");
    expect(result.reply).toBe("پاسخ محلی آزمایشگاه");
    expect(result.usageRecorded).toBe(false);
  });

  it("executes the real Smart Marketing Agent and keeps output review-only", () => {
    const result = createRinovyxMarketingDraft(product);
    expect(result.agent).toBe("RINOVYX Smart Marketing Agent");
    expect(result.variants).toHaveLength(3);
    expect(result.variants.every((draft) => draft.startsWith("سلام دوست عزیزم"))).toBe(true);
    expect(result.campaignBrief.executionMode).toBe("manual_review_only");
  });

  it("executes the real sales assistant without sending customer messages", () => {
    const result = createRinovyxSalesReplySuggestion({
      storeName: product.storeName,
      productName: product.productName,
      productDescription: product.productDescription,
      priceLabel: "120000 IRR",
      customerMessage: "قیمت این محصول چنده؟",
      tone: "friendly"
    });
    expect(result.customerIntent).toBe("price");
    expect(result.sellerReviewRequired).toBe(true);
    expect(result.externalMessageSent).toBe(false);
  });

  it("executes the real local-agent orchestrator without external providers", () => {
    const result = new RinovyxLocalAgentOrchestrator().run({ agent: "marketing", context: product });
    expect(result.mode).toBe("local_rules_no_external_ai");
    expect(result.variants).toHaveLength(3);
  });



  it("executes read-only analytics calculations with synthetic aggregate data", () => {
    const result = createRinovyxAnalyticsSummary({
      leads: "20",
      customers: "8",
      orders: "5",
      revenueMinorUnits: "600000",
      currencyCode: "IRR"
    });
    expect(result.capability).toBe("analysis");
    expect(result.mode).toBe("local_rules_no_external_ai");
    expect(result.metrics.leadToCustomerBasisPoints).toBe(4000);
    expect(result.metrics.customerToOrderBasisPoints).toBe(6250);
    expect(result.metrics.averageOrderValueMinorUnits).toBe("120000");
    expect(result.safetyNotes.join(" ")).toContain("هیچ تغییر مالی");
  });

  it("executes acquisition follow-up planning without creating tasks or sending messages", () => {
    const result = createRinovyxAcquisitionFollowUpPlan({
      customerName: "مخاطب نمونه",
      recordType: "lead",
      source: "instagram",
      createdAt: "2026-12-15T08:00:00.000Z",
      now: "2026-12-15T10:00:00.000Z",
      openFollowUpCount: 0,
      lastCompletedFollowUpAt: null,
      hasOrder: false
    });
    expect(result.capability).toBe("recovery");
    expect(result.priority).toBe("high");
    expect(result.sellerApprovalRequired).toBe(true);
    expect(result.taskCreated).toBe(false);
    expect(result.messageSent).toBe(false);
  });

  it("executes real growth attribution and QR generation with synthetic tenant data", () => {
    const code = "ABCDEFGHJKLMNPQR";
    const url = buildRinovyxGrowthUrl({
      tenantId,
      storeSlug: "lab-store",
      kind: "store",
      channel: "offline_qr"
    }, "https://rinovyx.ir", code);
    const first = parseRinovyxGrowthTouch({
      eventId: "00000000-0000-4000-8000-000000000005",
      visitorKey: "a".repeat(64),
      tenantId,
      channel: "offline_qr",
      referralCode: code,
      occurredAt: new Date("2026-12-15T00:00:00.000Z")
    });
    const attribution = recordRinovyxAttribution(null, first);
    expect(attribution.firstTouch).toEqual(first);
    expect(createRinovyxQrSvg(url)).toContain("<svg");
  });
});
