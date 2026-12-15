import { createHash } from "node:crypto";

export const RINOVYX_AGENTIC_ENGINE_VERSION = "1.0.0" as const;
export type RinovyxAgenticOperation = "marketing_draft" | "performance_report";
export interface RinovyxAgenticPrincipal {
  readonly tenantId: string;
  readonly subjectId: string;
  readonly permissions: readonly string[];
}
export interface RinovyxAgenticRequest {
  readonly tenantId: string;
  readonly subjectId: string;
  readonly operationId: string;
  readonly idempotencyKey: string;
  readonly operation: RinovyxAgenticOperation;
  readonly input: unknown;
}
export interface RinovyxAgenticUsage {
  readonly quantity: number;
  readonly unit: "operation" | "token" | "event";
}
export interface RinovyxAgenticLedger {
  reserve(input: { tenantId: string; operationId: string; idempotencyKey: string; fingerprint: string; operation: RinovyxAgenticOperation }): Promise<{ reservationId: string; replay?: boolean } | null>;
  settle(input: { tenantId: string; reservationId: string; fingerprint: string; usage: RinovyxAgenticUsage; resultFingerprint: string }): Promise<void>;
  markUnknown(input: { tenantId: string; reservationId: string; fingerprint: string }): Promise<void>;
}
export interface RinovyxAgenticEngineDependencies {
  authorize(principal: RinovyxAgenticPrincipal, operation: RinovyxAgenticOperation): Promise<boolean>;
  validate(operation: RinovyxAgenticOperation, input: unknown): boolean | Promise<boolean>;
  ledger: RinovyxAgenticLedger;
  execute(input: { tenantId: string; subjectId: string; operationId: string; operation: RinovyxAgenticOperation; input: unknown }): Promise<{ output: unknown; usage: RinovyxAgenticUsage }>;
}
export type RinovyxAgenticResult =
  | { status: "completed"; operationId: string; output: unknown; usage: RinovyxAgenticUsage }
  | { status: "rejected"; code: "INVALID_SCOPE" | "FORBIDDEN" | "INVALID_INPUT" | "QUOTA_EXCEEDED"; message: string }
  | { status: "pending_reconciliation"; operationId: string; message: string };

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "undefined";
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  const record = value as Record<string, unknown>;
  return "{" + Object.keys(record).sort().map(key => JSON.stringify(key) + ":" + canonical(record[key])).join(",") + "}";
}
function digest(value: unknown): string {
  return createHash("sha256").update(canonical(value)).digest("hex");
}
function identifier(value: string): boolean {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 200;
}
function validUsage(usage: RinovyxAgenticUsage): boolean {
  return Number.isSafeInteger(usage.quantity) && usage.quantity >= 0 &&
    ["operation", "token", "event"].includes(usage.unit);
}

/**
 * Shared product boundary for RINOVYX first-party workloads and future external
 * tenants. Auth, validation, durable usage accounting and execution are injected.
 * This boundary never publishes content or performs payments/refunds.
 */
export function createRinovyxAgenticMarketingEngine(deps: RinovyxAgenticEngineDependencies) {
  return Object.freeze({
    version: RINOVYX_AGENTIC_ENGINE_VERSION,
    async run(principal: RinovyxAgenticPrincipal, request: RinovyxAgenticRequest): Promise<RinovyxAgenticResult> {
      if (!principal || !request || !identifier(request.tenantId) || !identifier(request.subjectId) ||
        !identifier(request.operationId) || !identifier(request.idempotencyKey) ||
        principal.tenantId !== request.tenantId || principal.subjectId !== request.subjectId ||
        !["marketing_draft", "performance_report"].includes(request.operation)) {
        return { status: "rejected", code: "INVALID_SCOPE", message: "محدوده هویتی درخواست معتبر نیست." };
      }
      if (!await deps.authorize(principal, request.operation)) {
        return { status: "rejected", code: "FORBIDDEN", message: "مجوز انجام این عملیات وجود ندارد." };
      }
      if (!await deps.validate(request.operation, request.input)) {
        return { status: "rejected", code: "INVALID_INPUT", message: "ورودی با قرارداد عملیات سازگار نیست." };
      }

      const requestFingerprint = digest({
        tenantId: request.tenantId, subjectId: request.subjectId,
        operationId: request.operationId, operation: request.operation, input: request.input
      });
      let reservation: { reservationId: string; replay?: boolean } | null;
      try {
        reservation = await deps.ledger.reserve({
          tenantId: request.tenantId, operationId: request.operationId,
          idempotencyKey: request.idempotencyKey, fingerprint: requestFingerprint,
          operation: request.operation
        });
      } catch {
        return { status: "pending_reconciliation", operationId: request.operationId, message: "دفتر سهمیه در دسترس نیست؛ عملیات اجرا نشد." };
      }
      if (!reservation) {
        return { status: "rejected", code: "QUOTA_EXCEEDED", message: "سهمیه کافی نیست یا کلید تکرار با درخواست دیگری استفاده شده است." };
      }
      if (reservation.replay) {
        return { status: "pending_reconciliation", operationId: request.operationId, message: "درخواست تکراری شناسایی شد؛ نتیجه قبلی باید از مخزن idempotency بازیابی شود و اجرای دوباره مجاز نیست." };
      }

      try {
        const result = await deps.execute({
          tenantId: request.tenantId, subjectId: request.subjectId,
          operationId: request.operationId, operation: request.operation, input: request.input
        });
        if (!validUsage(result.usage)) throw new Error("Invalid usage receipt");
        await deps.ledger.settle({
          tenantId: request.tenantId, reservationId: reservation.reservationId,
          fingerprint: requestFingerprint, usage: result.usage, resultFingerprint: digest(result.output)
        });
        return { status: "completed", operationId: request.operationId, output: result.output, usage: result.usage };
      } catch {
        try {
          await deps.ledger.markUnknown({
            tenantId: request.tenantId, reservationId: reservation.reservationId, fingerprint: requestFingerprint
          });
        } catch { /* Retain conservative reservation; reconciliation is required. */ }
        return { status: "pending_reconciliation", operationId: request.operationId, message: "نتیجه قطعی نیست؛ پیش از اجرای مجدد باید مصرف و نتیجه تطبیق داده شود." };
      }
    }
  });
}
