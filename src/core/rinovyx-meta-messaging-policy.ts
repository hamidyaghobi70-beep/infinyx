export type RinovyxMetaMessagingEntryPoint =
  | "user_initiated_dm"
  | "click_to_instagram_ad"
  | "comment_private_reply"
  | "unknown";

export type RinovyxMetaMessagingDenialReason =
  | "provider_disconnected"
  | "permission_missing"
  | "conversation_not_user_initiated"
  | "thread_not_owned"
  | "recipient_opted_out"
  | "conversation_timestamp_invalid"
  | "conversation_window_expired"
  | "operator_approval_required"
  | "operator_approval_invalid"
  | "automation_feature_disabled"
  | "idempotency_unresolved";

export interface RinovyxMetaOutboundPolicyInput {
  readonly providerConnected: boolean;
  readonly messagingPermissionGranted: boolean;
  readonly entryPoint: RinovyxMetaMessagingEntryPoint;
  readonly inboundMessageAt: Date;
  readonly now: Date;
  /** Must be true only when Meta webhook/referral evidence proves the ad entry path. */
  readonly qualifyingClickToInstagramAdEvidence: boolean;
  readonly threadOwnedByRinovyxApp: boolean;
  readonly recipientOptedOut: boolean;
  readonly operatorApprovalId: string | null;
  readonly operatorUserId: string | null;
  readonly operatorApprovalValid: boolean;
  readonly automationDisclosureShown: boolean;
  readonly outboundFeatureEnabled: boolean;
  readonly idempotencyState: "new" | "already_sent" | "unknown";
}

export interface RinovyxMetaOutboundPolicyDecision {
  readonly allowed: boolean;
  readonly reason: RinovyxMetaMessagingDenialReason | "allowed";
  readonly standardWindowEndsAt: string | null;
  readonly extendedAdWindowEndsAt: string | null;
}

/**
 * Fail-closed gate for the first Instagram messaging integration.
 * The 7-day window is recognized only for verified Click-to-Instagram-ad
 * conversations; all other supported entry paths use the standard 24 hours.
 * This module does not send messages and cannot replace Meta's live policy.
 */
export function evaluateRinovyxMetaOutboundPolicy(
  input: RinovyxMetaOutboundPolicyInput
): RinovyxMetaOutboundPolicyDecision {
  const deny = (reason: RinovyxMetaMessagingDenialReason): RinovyxMetaOutboundPolicyDecision => ({
    allowed: false,
    reason,
    standardWindowEndsAt: null,
    extendedAdWindowEndsAt: null
  });

  if (!input.providerConnected) return deny("provider_disconnected");
  if (!input.messagingPermissionGranted) return deny("permission_missing");
  if (input.entryPoint === "unknown") return deny("conversation_not_user_initiated");
  if (!input.threadOwnedByRinovyxApp) return deny("thread_not_owned");
  if (input.recipientOptedOut) return deny("recipient_opted_out");
  if (!(input.inboundMessageAt instanceof Date) || !Number.isFinite(input.inboundMessageAt.getTime()) ||
      !(input.now instanceof Date) || !Number.isFinite(input.now.getTime()) ||
      input.inboundMessageAt.getTime() > input.now.getTime()) {
    return deny("conversation_timestamp_invalid");
  }

  const standardWindowEnd = input.inboundMessageAt.getTime() + 24 * 60 * 60 * 1000;
  const verifiedAdWindow = input.entryPoint === "click_to_instagram_ad" &&
    input.qualifyingClickToInstagramAdEvidence;
  const extendedAdWindowEnd = verifiedAdWindow
    ? input.inboundMessageAt.getTime() + 7 * 24 * 60 * 60 * 1000
    : null;
  const eligibleWindowEnd = extendedAdWindowEnd ?? standardWindowEnd;
  const dates = {
    standardWindowEndsAt: new Date(standardWindowEnd).toISOString(),
    extendedAdWindowEndsAt: extendedAdWindowEnd === null
      ? null
      : new Date(extendedAdWindowEnd).toISOString()
  };

  if (input.now.getTime() >= eligibleWindowEnd) {
    return { allowed: false, reason: "conversation_window_expired", ...dates };
  }
  if (!input.outboundFeatureEnabled) {
    return { allowed: false, reason: "automation_feature_disabled", ...dates };
  }
  if (!input.operatorApprovalId || !input.operatorUserId) {
    return { allowed: false, reason: "operator_approval_required", ...dates };
  }
  if (!input.operatorApprovalValid || !input.automationDisclosureShown) {
    return { allowed: false, reason: "operator_approval_invalid", ...dates };
  }
  if (input.idempotencyState === "already_sent") {
    return { allowed: false, reason: "idempotency_unresolved", ...dates };
  }
  if (input.idempotencyState === "unknown") {
    return { allowed: false, reason: "idempotency_unresolved", ...dates };
  }

  return { allowed: true, reason: "allowed", ...dates };
}
