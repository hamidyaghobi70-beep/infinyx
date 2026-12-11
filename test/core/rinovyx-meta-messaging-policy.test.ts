import { describe, expect, it } from "vitest";
import { evaluateRinovyxMetaOutboundPolicy } from "../../src/core/rinovyx-meta-messaging-policy.js";

const base = {
  providerConnected: true,
  messagingPermissionGranted: true,
  entryPoint: "user_initiated_dm" as const,
  inboundMessageAt: new Date("2026-12-11T00:00:00.000Z"),
  now: new Date("2026-12-11T12:00:00.000Z"),
  qualifyingClickToInstagramAdEvidence: false,
  threadOwnedByRinovyxApp: true,
  recipientOptedOut: false,
  operatorApprovalId: "approval-1",
  operatorUserId: "user-1",
  operatorApprovalValid: true,
  automationDisclosureShown: true,
  outboundFeatureEnabled: true,
  idempotencyState: "new" as const
};

describe("RINOVYX Meta outbound messaging policy", () => {
  it("allows an approved reply inside the standard 24-hour window", () => {
    expect(evaluateRinovyxMetaOutboundPolicy(base)).toMatchObject({
      allowed: true,
      reason: "allowed",
      standardWindowEndsAt: "2026-12-12T00:00:00.000Z"
    });
  });

  it("denies unknown or unsolicited conversations", () => {
    expect(evaluateRinovyxMetaOutboundPolicy({
      ...base, entryPoint: "unknown"
    }).reason).toBe("conversation_not_user_initiated");
  });

  it("does not grant a 7-day window without verified ad evidence", () => {
    expect(evaluateRinovyxMetaOutboundPolicy({
      ...base,
      entryPoint: "click_to_instagram_ad",
      now: new Date("2026-12-13T00:00:00.000Z")
    }).reason).toBe("conversation_window_expired");
  });

  it("recognizes the extended ad window only with verified evidence", () => {
    expect(evaluateRinovyxMetaOutboundPolicy({
      ...base,
      entryPoint: "click_to_instagram_ad",
      qualifyingClickToInstagramAdEvidence: true,
      now: new Date("2026-12-13T00:00:00.000Z")
    })).toMatchObject({
      allowed: true,
      reason: "allowed",
      extendedAdWindowEndsAt: "2026-12-18T00:00:00.000Z"
    });
  });

  it("denies a recipient who opted out", () => {
    expect(evaluateRinovyxMetaOutboundPolicy({
      ...base, recipientOptedOut: true
    }).reason).toBe("recipient_opted_out");
  });

  it("requires explicit operator approval and disclosure", () => {
    expect(evaluateRinovyxMetaOutboundPolicy({
      ...base, operatorApprovalId: null
    }).reason).toBe("operator_approval_required");
    expect(evaluateRinovyxMetaOutboundPolicy({
      ...base, automationDisclosureShown: false
    }).reason).toBe("operator_approval_invalid");
  });

  it("fails closed when the feature is disabled or send state is ambiguous", () => {
    expect(evaluateRinovyxMetaOutboundPolicy({
      ...base, outboundFeatureEnabled: false
    }).reason).toBe("automation_feature_disabled");
    expect(evaluateRinovyxMetaOutboundPolicy({
      ...base, idempotencyState: "unknown"
    }).reason).toBe("idempotency_unresolved");
    expect(evaluateRinovyxMetaOutboundPolicy({
      ...base, idempotencyState: "already_sent"
    }).reason).toBe("idempotency_unresolved");
  });

  it("rejects invalid and future inbound timestamps", () => {
    expect(evaluateRinovyxMetaOutboundPolicy({
      ...base, inboundMessageAt: new Date("invalid")
    }).reason).toBe("conversation_timestamp_invalid");
    expect(evaluateRinovyxMetaOutboundPolicy({
      ...base, inboundMessageAt: new Date("2026-12-12T00:00:00.000Z")
    }).reason).toBe("conversation_timestamp_invalid");
  });

  it("denies disconnected, unpermissioned, or non-owned threads", () => {
    expect(evaluateRinovyxMetaOutboundPolicy({
      ...base, providerConnected: false
    }).reason).toBe("provider_disconnected");
    expect(evaluateRinovyxMetaOutboundPolicy({
      ...base, messagingPermissionGranted: false
    }).reason).toBe("permission_missing");
    expect(evaluateRinovyxMetaOutboundPolicy({
      ...base, threadOwnedByRinovyxApp: false
    }).reason).toBe("thread_not_owned");
  });
});
