import type { TenantTransaction } from "../persistence/tenant-transaction.js";

export interface DurableAiUsageReservation {
  readonly reservationId: string;
  readonly state: "RESERVED" | "DISPATCHED" | "SETTLED" | "RELEASED" | "UNKNOWN_OUTCOME" | "RECONCILIATION_REQUIRED";
  readonly providerId: string;
  readonly modelId: string;
  readonly pricingVersion: string;
  readonly currencyCode: string;
  readonly maximumInputTokens: number;
  readonly maximumOutputTokens: number;
  readonly reservedMaximumMinorUnits: string;
}

interface ReservationRow {
  reservation_id: string;
  provider_id: string;
  model_id: string;
  pricing_version: string;
  currency_code: string;
  maximum_input_tokens: string | number;
  maximum_output_tokens: string | number;
  reserved_maximum_minor_units: string | number;
  state: DurableAiUsageReservation["state"];
}

function safePositiveInteger(value: string | number, field: string): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new RangeError(`Persisted AI usage ${field} is outside the safe integer range.`);
  }
  return parsed;
}

/** Calls the SECURITY DEFINER boundary; the application role has no direct ledger table grants. */
export async function reserveDurableAiProviderUsage(
  transaction: TenantTransaction,
  input: {
    readonly tenantId: string;
    readonly operationClass: string;
    readonly idempotencyKey: string;
    readonly requestFingerprint: string;
    readonly reservationId: string;
  }
): Promise<DurableAiUsageReservation | null> {
  const rows = await transaction.query<ReservationRow>(
    `SELECT reservation_id::text, provider_id, model_id, pricing_version, currency_code,
            maximum_input_tokens::text, maximum_output_tokens::text,
            reserved_maximum_minor_units::text, state
       FROM public.rinovyx_reserve_ai_provider_usage($1, $2, $3, $4, $5::uuid)`,
    [input.tenantId, input.operationClass, input.idempotencyKey, input.requestFingerprint, input.reservationId]
  );
  const row = rows[0];
  if (!row) return null;
  return Object.freeze({
    reservationId: row.reservation_id,
    state: row.state,
    providerId: row.provider_id,
    modelId: row.model_id,
    pricingVersion: row.pricing_version,
    currencyCode: row.currency_code,
    maximumInputTokens: safePositiveInteger(row.maximum_input_tokens, "maximum_input_tokens"),
    maximumOutputTokens: safePositiveInteger(row.maximum_output_tokens, "maximum_output_tokens"),
    reservedMaximumMinorUnits: String(row.reserved_maximum_minor_units)
  });
}

export async function markDurableAiProviderUsageDispatched(
  transaction: TenantTransaction, tenantId: string, reservationId: string
): Promise<boolean> {
  const rows = await transaction.query<{ dispatched: boolean }>(
    "SELECT public.rinovyx_mark_ai_provider_usage_dispatched($1, $2::uuid) AS dispatched",
    [tenantId, reservationId]
  );
  return rows[0]?.dispatched === true;
}

export async function markDurableAiProviderUsageUnknown(
  transaction: TenantTransaction, tenantId: string, reservationId: string
): Promise<void> {
  await transaction.query(
    "SELECT public.rinovyx_mark_ai_provider_usage_unknown($1, $2::uuid)",
    [tenantId, reservationId]
  );
}

export async function settleDurableAiProviderUsage(
  transaction: TenantTransaction,
  input: {
    readonly tenantId: string;
    readonly reservationId: string;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly providerRequestId: string | null;
    readonly evidenceHash: string;
  }
): Promise<"SETTLED" | "RECONCILIATION_REQUIRED"> {
  if (!Number.isSafeInteger(input.inputTokens) || input.inputTokens < 0 ||
      !Number.isSafeInteger(input.outputTokens) || input.outputTokens < 0) {
    throw new RangeError("Provider token usage must be non-negative safe integers.");
  }
  const rows = await transaction.query<{ state: "SETTLED" | "RECONCILIATION_REQUIRED" }>(
    "SELECT public.rinovyx_settle_ai_provider_usage($1, $2::uuid, $3, $4, $5, $6) AS state",
    [input.tenantId, input.reservationId, input.inputTokens, input.outputTokens,
      input.providerRequestId, input.evidenceHash]
  );
  const state = rows[0]?.state;
  if (state !== "SETTLED" && state !== "RECONCILIATION_REQUIRED") {
    throw new Error("AI provider usage settlement returned an unknown state.");
  }
  return state;
}

export async function releaseDurableAiProviderUsageBeforeDispatch(
  transaction: TenantTransaction, tenantId: string, reservationId: string, evidenceHash: string
): Promise<void> {
  await transaction.query(
    "SELECT public.rinovyx_release_ai_provider_usage($1, $2::uuid, $3)",
    [tenantId, reservationId, evidenceHash]
  );
}
