import { createHash } from "node:crypto";

export const RINOVYX_AGENTIC_ENGINE_VERSION = "1.1.0" as const;

export class RinovyxAgenticIdempotencyConflictError extends Error {
  constructor() {
    super("The idempotency key is already bound to a different request.");
    this.name = "RinovyxAgenticIdempotencyConflictError";
  }
}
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
export interface RinovyxAgenticStoredResult {
  readonly output: unknown;
  readonly usage: RinovyxAgenticUsage;
}
export interface RinovyxAgenticLedger {
  /** Atomically reserve quota and bind tenant + idempotency key + request fingerprint. */
  reserve(input: { tenantId: string; operationId: string; idempotencyKey: string; fingerprint: string; operation: RinovyxAgenticOperation }): Promise<{ reservationId: string; replay?: boolean } | null>;
  /** Atomically claim RESERVED -> DISPATCHED. Exactly one concurrent caller may receive true. */
  markDispatched(input: { tenantId: string; reservationId: string; fingerprint: string }): Promise<boolean>;
  /** Atomically settle usage and persist the completed result for safe idempotent replay. */
  complete(input: { tenantId: string; reservationId: string; fingerprint: string; usage: RinovyxAgenticUsage; resultFingerprint: string; result: unknown }): Promise<void>;
  getCompleted(input: { tenantId: string; operationId: string; fingerprint: string }): Promise<RinovyxAgenticStoredResult | null>;
  markUnknown(input: { tenantId: string; reservationId: string; fingerprint: string }): Promise<void>;
}
export interface RinovyxAgenticEngineDependencies {
  authorize(principal: RinovyxAgenticPrincipal, operation: RinovyxAgenticOperation): Promise<boolean>;
  validate(operation: RinovyxAgenticOperation, input: unknown): boolean | Promise<boolean>;
  ledger: RinovyxAgenticLedger;
  execute(input: { tenantId: string; subjectId: string; operationId: string; operation: RinovyxAgenticOperation; input: unknown }): Promise<{ output: unknown; usage: RinovyxAgenticUsage }>;
}
export type RinovyxAgenticResult =
  | { status: "completed"; operationId: string; output: unknown; usage: RinovyxAgenticUsage; replayed: boolean }
  | { status: "rejected"; code: "INVALID_SCOPE" | "FORBIDDEN" | "INVALID_INPUT" | "QUOTA_EXCEEDED" | "IDEMPOTENCY_CONFLICT"; message: string }
  | { status: "pending_reconciliation"; operationId: string; message: string };

const MAX_FINGERPRINT_INPUT_BYTES = 64 * 1024;
function canonical(value: unknown, seen = new Set<object>(), depth = 0): string {
  if (depth > 48) throw new TypeError("Request fingerprint nesting limit exceeded.");
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Non-finite numbers are not valid request data.");
    return JSON.stringify(value);
  }
  if (typeof value !== "object") throw new TypeError("Request contains non-JSON data.");
  if (seen.has(value)) throw new TypeError("Cyclic request data is not supported.");
  seen.add(value);
  try {
    if (Array.isArray(value)) return "[" + value.map(item => canonical(item, seen, depth + 1)).join(",") + "]";
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new TypeError("Only plain JSON objects are supported.");
    const record = value as Record<string, unknown>;
    return "{" + Object.keys(record).sort().map(key => JSON.stringify(key) + ":" + canonical(record[key], seen, depth + 1)).join(",") + "}";
  } finally {
    seen.delete(value);
  }
}
function digest(value: unknown): string {
  const serialized = canonical(value);
  if (Buffer.byteLength(serialized, "utf8") > MAX_FINGERPRINT_INPUT_BYTES) throw new RangeError("Request exceeds the fingerprint size limit.");
  return createHash("sha256").update(serialized).digest("hex");
}
function identifier(value: string): boolean {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 200 &&
    !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
}
function validUsage(usage: RinovyxAgenticUsage): boolean {
  return !!usage && Number.isSafeInteger(usage.quantity) && usage.quantity >= 0 &&
    (usage.unit === "operation" || usage.unit === "token" || usage.unit === "event");
}

/**
 * Shared multi-tenant product boundary. The durable ledger is responsible for
 * atomic quota admission, dispatch claims, result persistence and replay.
 * No publishing, messaging, payments or refunds are performed here.
 */
export function createRinovyxAgenticMarketingEngine(deps: RinovyxAgenticEngineDependencies) {
  return Object.freeze({
    version: RINOVYX_AGENTIC_ENGINE_VERSION,
    async run(principal: RinovyxAgenticPrincipal, request: RinovyxAgenticRequest): Promise<RinovyxAgenticResult> {
      if (!principal || !request || !identifier(request.tenantId) || !identifier(request.subjectId) ||
        !identifier(request.operationId) || !identifier(request.idempotencyKey) ||
        principal.tenantId !== request.tenantId || principal.subjectId !== request.subjectId ||
        (request.operation !== "marketing_draft" && request.operation !== "performance_report")) {
        return { status: "rejected", code: "INVALID_SCOPE", message: "محدوده هویتی درخواست معتبر نیست." };
      }
      let requestFingerprint: string;
      try {
        requestFingerprint = digest({
          tenantId: request.tenantId, subjectId: request.subjectId,
          operationId: request.operationId, operation: request.operation, input: request.input
        });
      } catch {
        return { status: "rejected", code: "INVALID_INPUT", message: "ورودی باید داده JSON معتبر و در محدوده اندازه مجاز باشد." };
      }
      if (!await deps.authorize(principal, request.operation)) {
        return { status: "rejected", code: "FORBIDDEN", message: "مجوز انجام این عملیات وجود ندارد." };
      }
      if (!await deps.validate(request.operation, request.input)) {
        return { status: "rejected", code: "INVALID_INPUT", message: "ورودی با قرارداد عملیات سازگار نیست." };
      }

      let reservation: { reservationId: string; replay?: boolean } | null;
      try {
        reservation = await deps.ledger.reserve({
          tenantId: request.tenantId, operationId: request.operationId,
          idempotencyKey: request.idempotencyKey, fingerprint: requestFingerprint,
          operation: request.operation
        });
      } catch (error) {
        if (error instanceof RinovyxAgenticIdempotencyConflictError) {
          return { status: "rejected", code: "IDEMPOTENCY_CONFLICT", message: "این کلید قبلاً برای درخواست دیگری استفاده شده است؛ برای درخواست جدید یک کلید تازه انتخاب کنید." };
        }
        return { status: "pending_reconciliation", operationId: request.operationId, message: "دفتر سهمیه در دسترس نیست؛ عملیات اجرا نشد." };
      }
      if (!reservation) {
        return { status: "rejected", code: "QUOTA_EXCEEDED", message: "سهمیه کافی نیست یا کلید تکرار با درخواست دیگری استفاده شده است." };
      }
      if (reservation.replay) {
        try {
          const previous = await deps.ledger.getCompleted({
            tenantId: request.tenantId, operationId: request.operationId, fingerprint: requestFingerprint
          });
          if (previous && validUsage(previous.usage)) {
            return { status: "completed", operationId: request.operationId, output: previous.output, usage: previous.usage, replayed: true };
          }
        } catch { /* Do not redispatch when result recovery is unavailable. */ }
        return { status: "pending_reconciliation", operationId: request.operationId, message: "درخواست قبلی هنوز نتیجه قابل‌بازیابی ندارد؛ اجرای مجدد تا تطبیق وضعیت ممنوع است." };
      }

      let claimed = false;
      try {
        claimed = await deps.ledger.markDispatched({
          tenantId: request.tenantId, reservationId: reservation.reservationId, fingerprint: requestFingerprint
        });
      } catch {
        return { status: "pending_reconciliation", operationId: request.operationId, message: "ثبت مجوز اجرای یکتا ناموفق بود؛ عملیات اجرا نشد." };
      }
      if (!claimed) {
        return { status: "pending_reconciliation", operationId: request.operationId, message: "این عملیات قبلاً توسط درخواست دیگری دریافت شده؛ اجرای موازی مسدود شد." };
      }

      try {
        const result = await deps.execute({
          tenantId: request.tenantId, subjectId: request.subjectId,
          operationId: request.operationId, operation: request.operation, input: request.input
        });
        if (!validUsage(result.usage)) throw new Error("Invalid usage receipt");
        const resultFingerprint = digest(result.output);
        await deps.ledger.complete({
          tenantId: request.tenantId, reservationId: reservation.reservationId,
          fingerprint: requestFingerprint, usage: result.usage,
          resultFingerprint, result: result.output
        });
        return { status: "completed", operationId: request.operationId, output: result.output, usage: result.usage, replayed: false };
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
