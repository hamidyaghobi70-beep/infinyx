import { describe, expect, it } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import {
  createRinovyxMarketingRecoveryCapability,
  RinovyxMarketingRecoveryCapabilityUnavailableError
} from "../../src/core/rinovyx-marketing-recovery-capability.js";

describe("RINOVYX Core marketing recovery capability", () => {
  it("allows deterministic suggestions only while Core is running", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxMarketingRecoveryCapability();
    core.register({ id: "rinovyx-marketing-growth", version: "1.0.0" });
    core.register(capability.module);
    const context = {
      customerName: "مشتری آزمایشی",
      recordType: "lead" as const,
      source: "instagram" as const,
      createdAt: "2026-12-09T08:00:00.000Z",
      now: "2026-12-10T08:00:00.000Z",
      openFollowUpCount: 0,
      lastCompletedFollowUpAt: null,
      hasOrder: false
    };

    expect(() => capability.port.suggest(context))
      .toThrow(RinovyxMarketingRecoveryCapabilityUnavailableError);
    await core.initialize();
    await core.start();
    expect(capability.port.suggest(context)).toMatchObject({
      agent: "RINOVYX Smart Marketing Agent",
      capability: "recovery",
      priority: "high",
      sellerApprovalRequired: true,
      taskCreated: false,
      messageSent: false
    });
    await core.stop();
    expect(() => capability.port.suggest(context))
      .toThrow(RinovyxMarketingRecoveryCapabilityUnavailableError);
  });

  it("preserves domain validation through the Core port", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxMarketingRecoveryCapability();
    core.register({ id: "rinovyx-marketing-growth", version: "1.0.0" });
    core.register(capability.module);
    await core.initialize();
    await core.start();
    expect(() => capability.port.suggest({
      customerName: " ",
      recordType: "lead",
      source: "unknown",
      createdAt: "2026-12-09T08:00:00.000Z",
      now: "2026-12-10T08:00:00.000Z",
      openFollowUpCount: 0,
      lastCompletedFollowUpAt: null,
      hasOrder: false
    })).toThrow(TypeError);
  });
});
