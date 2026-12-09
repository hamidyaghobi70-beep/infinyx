/**
 * RINOVYX server-side entitlement evaluation.
 *
 * This module consumes a trusted snapshot loaded by the server for the
 * authenticated tenant. Never construct a snapshot from client input.
 * A plan label alone is not an entitlement grant.
 */

import { isRinovyxPlanCode, type RinovyxPlanCode } from "./plan-catalog.js";

export const RINOVYX_FEATURE_KEYS = Object.freeze([
  "store.profile.manage",
  "products.manage",
  "leads.manage",
  "assistant.reply_suggestion",
  "followups.manage",
  "orders.manage",
  "reporting.basic",
  "data.csv_import_export",
  "team.invitations",
  "customer.activity_timeline",
  "workspace.saved_views",
  "reporting.advanced"
] as const);

export type RinovyxFeatureKey = (typeof RINOVYX_FEATURE_KEYS)[number];

export interface RinovyxEntitlementSnapshot {
  readonly storeId: string;
  readonly planCode: RinovyxPlanCode;
  readonly planVersionId: string;
  readonly entitlementSetVersionId: string | null;
  readonly subscriptionStatus: "active" | "inactive";
  readonly effectiveFrom: string | null;
  readonly effectiveUntil: string | null;
  readonly features: readonly string[];
}

export type EntitlementDenialReason =
  | "no_subscription"
  | "subscription_inactive"
  | "entitlement_set_missing"
  | "invalid_snapshot"
  | "tenant_mismatch"
  | "not_yet_effective"
  | "expired"
  | "unknown_feature"
  | "feature_not_included";

export type FeatureEntitlementDecision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reason: EntitlementDenialReason };

function isFeatureKey(value: string): value is RinovyxFeatureKey {
  return (RINOVYX_FEATURE_KEYS as readonly string[]).includes(value);
}

function isValidIdentifier(value: string): boolean {
  return value.trim().length > 0 && value.length <= 256;
}

/**
 * Evaluate a feature grant. Call only after loading the snapshot from a
 * trusted server-side repository scoped to the authenticated store.
 */
export function evaluateFeatureEntitlement(
  snapshot: RinovyxEntitlementSnapshot | null,
  authenticatedStoreId: string,
  feature: string,
  at: Date = new Date()
): FeatureEntitlementDecision {
  if (!isFeatureKey(feature)) {
    return { allowed: false, reason: "unknown_feature" };
  }

  if (!snapshot) {
    return { allowed: false, reason: "no_subscription" };
  }

  if (!isValidIdentifier(authenticatedStoreId)) {
    return { allowed: false, reason: "invalid_snapshot" };
  }

  if (snapshot.storeId !== authenticatedStoreId) {
    return { allowed: false, reason: "tenant_mismatch" };
  }

  if (
    !isValidIdentifier(snapshot.storeId) ||
    !isValidIdentifier(snapshot.planVersionId) ||
    !isRinovyxPlanCode(snapshot.planCode) ||
    !Array.isArray(snapshot.features) ||
    snapshot.features.some((candidate) => typeof candidate !== "string" || !isFeatureKey(candidate)) ||
    !Number.isFinite(at.getTime())
  ) {
    return { allowed: false, reason: "invalid_snapshot" };
  }

  if (snapshot.subscriptionStatus !== "active") {
    return { allowed: false, reason: "subscription_inactive" };
  }

  if (!snapshot.entitlementSetVersionId ||
      !isValidIdentifier(snapshot.entitlementSetVersionId)) {
    return { allowed: false, reason: "entitlement_set_missing" };
  }

  if (!snapshot.effectiveFrom) {
    return { allowed: false, reason: "invalid_snapshot" };
  }

  const effectiveFrom = Date.parse(snapshot.effectiveFrom);
  const effectiveUntil = snapshot.effectiveUntil === null
    ? null
    : Date.parse(snapshot.effectiveUntil);

  if (
    !Number.isFinite(effectiveFrom) ||
    (effectiveUntil !== null && !Number.isFinite(effectiveUntil)) ||
    (effectiveUntil !== null && effectiveUntil <= effectiveFrom)
  ) {
    return { allowed: false, reason: "invalid_snapshot" };
  }

  if (at.getTime() < effectiveFrom) {
    return { allowed: false, reason: "not_yet_effective" };
  }

  if (effectiveUntil !== null && at.getTime() >= effectiveUntil) {
    return { allowed: false, reason: "expired" };
  }

  if (!snapshot.features.includes(feature)) {
    return { allowed: false, reason: "feature_not_included" };
  }

  return { allowed: true };
}

export class FeatureNotEntitledError extends Error {
  public readonly code = "feature_not_entitled";

  public constructor(
    public readonly feature: string,
    public readonly reason: EntitlementDenialReason
  ) {
    super(`RINOVYX feature '${feature}' is not entitled: ${reason}`);
    this.name = "FeatureNotEntitledError";
  }
}

export function assertFeatureEntitled(
  snapshot: RinovyxEntitlementSnapshot | null,
  authenticatedStoreId: string,
  feature: string,
  at: Date = new Date()
): void {
  const decision = evaluateFeatureEntitlement(snapshot, authenticatedStoreId, feature, at);

  if (!decision.allowed) {
    throw new FeatureNotEntitledError(feature, decision.reason);
  }
}
