/**
 * Tenant-scoped persistence for ZarinPal subscription payment attempts.
 *
 * Invoice totals are read from the issued immutable invoice snapshot. The
 * browser never supplies an amount, tenant identity is checked by the
 * authenticated tenant transaction, and idempotency conflicts fail closed.
 */
import type { AuthenticatedPrincipal } from "../core/authenticated-principal.js";
import {
  getTenantTransactionContext,
  withTenantTransaction,
  type TenantSqlPool,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";
import { SubscriptionRepositoryBoundaryError } from "./subscription-repository.js";

export interface SubscriptionPaymentAttempt {
  readonly tenantId: string;
  readonly attemptId: string;
  readonly invoiceId: string;
  readonly providerNamespace: "zarinpal";
  readonly providerAccountRef: string;
  readonly idempotencyKey: string;
  readonly authority: string | null;
  readonly amountRial: string;
  readonly state: "creating" | "pending" | "verified" | "rejected" | "unknown_outcome" | "review_required";
  readonly redirectUrl: string | null;
  readonly providerReferenceId: string | null;
  readonly verifiedAt: string | null;
}

export type CreateAttemptResult =
  | { readonly status: "created"; readonly attempt: SubscriptionPaymentAttempt }
  | { readonly status: "idempotent_replay"; readonly attempt: SubscriptionPaymentAttempt }
  | { readonly status: "idempotency_conflict" }
  | { readonly status: "invoice_not_payable" };

interface AttemptRow {
  readonly tenant_id: string;
  readonly attempt_id: string;
  readonly invoice_id: string;
  readonly provider_namespace: string;
  readonly provider_account_ref: string;
  readonly idempotency_key: string;
  readonly authority: string | null;
  readonly amount_rial: string;
  readonly state: SubscriptionPaymentAttempt["state"];
  readonly redirect_url: string | null;
  readonly provider_reference_id: string | null;
  readonly verified_at: Date | string | null;
}
interface InvoiceAmountRow {
  readonly total_minor_units: string;
  readonly currency_code: string;
  readonly currency_minor_unit_exponent: number;
}

function validText(value: string, maximum = 256): boolean {
  return typeof value === "string" && value.trim().length > 0 &&
    value.length <= maximum && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
}
function validUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
}
export function isValidZarinpalRedirectUrl(value: string, authority: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  return parsed.protocol === "https:" &&
    (parsed.hostname === "www.zarinpal.com" || parsed.hostname === "sandbox.zarinpal.com") &&
    parsed.port === "" &&
    parsed.username === "" &&
    parsed.password === "" &&
    parsed.pathname === `/pg/StartPay/${authority}` &&
    parsed.search === "" &&
    parsed.hash === "";
}
function toIso(value: Date | string | null): string | null {
  if (value === null) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new SubscriptionRepositoryBoundaryError("Invalid payment attempt timestamp");
  }
  return date.toISOString();
}
function mapAttempt(row: AttemptRow): SubscriptionPaymentAttempt {
  if (row.provider_namespace !== "zarinpal" ||
      !/^[1-9][0-9]*$/u.test(row.amount_rial) ||
      (row.authority !== null && !/^[A-Za-z0-9_-]{8,64}$/u.test(row.authority))) {
    throw new SubscriptionRepositoryBoundaryError("Invalid persisted subscription payment attempt");
  }
  return Object.freeze({
    tenantId: row.tenant_id,
    attemptId: row.attempt_id,
    invoiceId: row.invoice_id,
    providerNamespace: "zarinpal",
    providerAccountRef: row.provider_account_ref,
    idempotencyKey: row.idempotency_key,
    authority: row.authority,
    amountRial: row.amount_rial,
    state: row.state,
    redirectUrl: row.redirect_url,
    providerReferenceId: row.provider_reference_id,
    verifiedAt: toIso(row.verified_at)
  });
}
const ATTEMPT_COLUMNS = `
  tenant_id, attempt_id::text AS attempt_id, invoice_id,
  provider_namespace, provider_account_ref, idempotency_key,
  authority, amount_rial::text AS amount_rial, state, redirect_url,
  provider_reference_id, verified_at
`;

export function createPostgresSubscriptionPaymentAttemptRepository(input: {
  readonly pool: TenantSqlPool;
  readonly principal: AuthenticatedPrincipal;
  readonly tenantId: string;
}) {
  if (!validText(input.tenantId)) {
    throw new SubscriptionRepositoryBoundaryError("Invalid bound payment tenant");
  }

  async function transaction<T>(work: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    return withTenantTransaction(input.pool, input.principal, input.tenantId, async tx => {
      const context = getTenantTransactionContext(tx, input.principal);
      if (context.tenantId !== input.tenantId) {
        throw new SubscriptionRepositoryBoundaryError("Authenticated payment tenant mismatch");
      }
      return work(tx);
    });
  }

  return Object.freeze({
    async create(inputAttempt: {
      readonly attemptId: string;
      readonly invoiceId: string;
      readonly providerAccountRef: string;
      readonly idempotencyKey: string;
    }): Promise<CreateAttemptResult> {
      if (!validUuid(inputAttempt.attemptId) ||
          !validText(inputAttempt.invoiceId) ||
          !validText(inputAttempt.providerAccountRef) ||
          !validText(inputAttempt.idempotencyKey)) {
        throw new TypeError("Invalid subscription payment attempt input");
      }
      return transaction(async tx => {
        const invoices = await tx.query<InvoiceAmountRow>(
          `SELECT total_minor_units::text AS total_minor_units,
                  currency_code, currency_minor_unit_exponent
             FROM rinovyx_subscription_invoices
            WHERE tenant_id = $1 AND invoice_id = $2 AND status = 'issued'
            FOR UPDATE`,
          [input.tenantId, inputAttempt.invoiceId]
        );
        const invoice = invoices[0];
        if (!invoice || invoice.currency_code !== "IRR" ||
            invoice.currency_minor_unit_exponent !== 0 ||
            !/^[1-9][0-9]*$/u.test(invoice.total_minor_units)) {
          return { status: "invoice_not_payable" } as const;
        }

        const inserted = await tx.query<AttemptRow>(
          `INSERT INTO rinovyx_subscription_payment_attempts
            (tenant_id, attempt_id, invoice_id, provider_namespace,
             provider_account_ref, idempotency_key, amount_rial, state)
           VALUES ($1, $2::uuid, $3, 'zarinpal', $4, $5, $6::bigint, 'creating')
           ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
           RETURNING ${ATTEMPT_COLUMNS}`,
          [input.tenantId, inputAttempt.attemptId, inputAttempt.invoiceId,
            inputAttempt.providerAccountRef, inputAttempt.idempotencyKey,
            invoice.total_minor_units]
        );
        if (inserted[0]) {
          return { status: "created", attempt: mapAttempt(inserted[0]) } as const;
        }

        const existing = await tx.query<AttemptRow>(
          `SELECT ${ATTEMPT_COLUMNS}
             FROM rinovyx_subscription_payment_attempts
            WHERE tenant_id = $1 AND idempotency_key = $2
            FOR UPDATE`,
          [input.tenantId, inputAttempt.idempotencyKey]
        );
        const row = existing[0];
        if (!row || row.invoice_id !== inputAttempt.invoiceId ||
            row.provider_account_ref !== inputAttempt.providerAccountRef ||
            row.amount_rial !== invoice.total_minor_units) {
          return { status: "idempotency_conflict" } as const;
        }
        return { status: "idempotent_replay", attempt: mapAttempt(row) } as const;
      });
    },

    async bindAuthority(inputAuthority: {
      readonly attemptId: string;
      readonly authority: string;
      readonly redirectUrl: string;
      readonly expiresAt: string | null;
    }): Promise<SubscriptionPaymentAttempt | null> {
      if (!validUuid(inputAuthority.attemptId) ||
          !/^[A-Za-z0-9_-]{8,64}$/u.test(inputAuthority.authority) ||
          !isValidZarinpalRedirectUrl(inputAuthority.redirectUrl, inputAuthority.authority) ||
          (inputAuthority.expiresAt !== null && !Number.isFinite(Date.parse(inputAuthority.expiresAt)))) {
        throw new TypeError("Invalid ZarinPal authority binding");
      }
      return transaction(async tx => {
        const rows = await tx.query<AttemptRow>(
          `UPDATE rinovyx_subscription_payment_attempts
              SET authority = $3, redirect_url = $4, expires_at = $5::timestamptz,
                  state = 'pending', updated_at = clock_timestamp()
            WHERE tenant_id = $1 AND attempt_id = $2::uuid
              AND state = 'creating' AND authority IS NULL
            RETURNING ${ATTEMPT_COLUMNS}`,
          [input.tenantId, inputAuthority.attemptId, inputAuthority.authority,
            inputAuthority.redirectUrl, inputAuthority.expiresAt]
        );
        return rows[0] ? mapAttempt(rows[0]) : null;
      });
    },

    async markUnknownOutcome(attemptId: string): Promise<boolean> {
      if (!validUuid(attemptId)) throw new TypeError("Invalid payment attempt ID");
      return transaction(async tx => {
        const rows = await tx.query<{ attempt_id: string }>(
          `UPDATE rinovyx_subscription_payment_attempts
              SET state = 'unknown_outcome', updated_at = clock_timestamp()
            WHERE tenant_id = $1 AND attempt_id = $2::uuid
              AND state = 'creating'
            RETURNING attempt_id`,
          [input.tenantId, attemptId]
        );
        return rows.length === 1;
      });
    }
  });
}
