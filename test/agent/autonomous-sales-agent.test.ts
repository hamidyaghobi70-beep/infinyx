import { describe, expect, it, vi } from "vitest";
import { AutonomousSalesAgent } from "../../src/agent/autonomous-sales-agent.js";
import type { ModelPort } from "../../src/agent/model-port.js";
import type { CustomerAcquisitionEngine } from "../../src/acquisition/index.js";

const inbound = {
  store: {
    tenantId: "tenant-a",
    locale: "fa" as const,
    products: [{
      productId: "product-1",
      name: "کفش ورزشی",
      description: "مناسب دویدن",
      price: "۲,۵۰۰,۰۰۰ تومان",
      availability: "موجود"
    }],
    deliveryPolicy: "ارسال به سراسر ایران",
    returnPolicy: "امکان بازگشت طبق شرایط فروشگاه"
  },
  channel: "instagram" as const,
  recipientRef: "ig-scoped-recipient",
  customerRef: "customer-1",
  messageText: "قیمت کفش چقدر است؟",
  idempotencyKey: "inbound-message-1",
  receivedAt: new Date().toISOString(),
  recipient: {
    inboundConversation: true,
    eligible: true,
    optedOut: false,
    messagingWindowOpen: true
  }
};

function makeAgent(overrides: {
  model?: ModelPort;
  policy?: {
    authorizeReply: ReturnType<typeof vi.fn>;
    authorizeFollowUp: ReturnType<typeof vi.fn>;
  };
  delivery?: { send: ReturnType<typeof vi.fn> };
  followUps?: { schedule: ReturnType<typeof vi.fn> };
} = {}) {
  const model: ModelPort = overrides.model ?? {
    complete: vi.fn(async () => JSON.stringify({
      intent: "price_question",
      replyText: "قیمت محصول طبق اطلاعات فروشگاه ۲,۵۰۰,۰۰۰ تومان است.",
      recommendedProductIds: ["product-1"],
      followUpMinutes: 60,
      requiresHuman: false
    }))
  };
  const policy = overrides.policy ?? {
    authorizeReply: vi.fn(async () => ({ allowed: true, reasonCode: "ALLOWED" })),
    authorizeFollowUp: vi.fn(async () => ({ allowed: true, reasonCode: "ALLOWED" }))
  };
  const delivery = overrides.delivery ?? {
    send: vi.fn(async () => ({ status: "sent" as const, providerMessageId: "provider-1" }))
  };
  const followUps = overrides.followUps ?? { schedule: vi.fn(async () => undefined) };
  const acquisition = { run: vi.fn() } as unknown as CustomerAcquisitionEngine;
  const opportunities = { upsertRankedProspects: vi.fn(async () => 0) };
  return {
    agent: new AutonomousSalesAgent(model, acquisition, opportunities, policy, delivery, followUps),
    model,
    policy,
    delivery,
    followUps,
    acquisition,
    opportunities
  };
}

describe("RINOVYX AI-first sales agent", () => {
  it("answers an eligible inbound question and schedules a policy-approved follow-up", async () => {
    const setup = makeAgent();
    const result = await setup.agent.handleInbound(inbound);
    expect(result).toMatchObject({
      status: "sent",
      intent: "price_question",
      recommendedProductIds: ["product-1"],
      followUpScheduled: true,
      providerMessageId: "provider-1"
    });
    expect(setup.delivery.send).toHaveBeenCalledOnce();
    expect(setup.followUps.schedule).toHaveBeenCalledOnce();
  });

  it("never invokes the model or sends a message to an opted-out recipient", async () => {
    const setup = makeAgent();
    const result = await setup.agent.handleInbound({
      ...inbound,
      recipient: { ...inbound.recipient, optedOut: true }
    });
    expect(result).toEqual({ status: "blocked", reasonCode: "RECIPIENT_OPTED_OUT" });
    expect(setup.model.complete).not.toHaveBeenCalled();
    expect(setup.delivery.send).not.toHaveBeenCalled();
  });

  it("does not send when the channel policy denies the reply", async () => {
    const policy = {
      authorizeReply: vi.fn(async () => ({ allowed: false, reasonCode: "CHANNEL_NOT_AUTHORIZED" })),
      authorizeFollowUp: vi.fn(async () => ({ allowed: true, reasonCode: "ALLOWED" }))
    };
    const setup = makeAgent({ policy });
    const result = await setup.agent.handleInbound(inbound);
    expect(result).toEqual({ status: "blocked", reasonCode: "CHANNEL_NOT_AUTHORIZED" });
    expect(setup.model.complete).not.toHaveBeenCalled();
    expect(setup.delivery.send).not.toHaveBeenCalled();
  });

  it("escalates uncertain or sensitive conversations instead of sending", async () => {
    const model: ModelPort = {
      complete: vi.fn(async () => JSON.stringify({
        intent: "other",
        replyText: null,
        recommendedProductIds: [],
        followUpMinutes: null,
        requiresHuman: true
      }))
    };
    const setup = makeAgent({ model });
    const result = await setup.agent.handleInbound(inbound);
    expect(result).toEqual({ status: "escalated", intent: "other" });
    expect(setup.delivery.send).not.toHaveBeenCalled();
  });

  it("rejects model recommendations for products outside the tenant catalog", async () => {
    const model: ModelPort = {
      complete: vi.fn(async () => JSON.stringify({
        intent: "product_question",
        replyText: "این محصول را بخرید.",
        recommendedProductIds: ["another-tenant-product"],
        followUpMinutes: null,
        requiresHuman: false
      }))
    };
    const setup = makeAgent({ model });
    await expect(setup.agent.handleInbound(inbound)).rejects.toThrow(TypeError);
    expect(setup.delivery.send).not.toHaveBeenCalled();
  });
});
