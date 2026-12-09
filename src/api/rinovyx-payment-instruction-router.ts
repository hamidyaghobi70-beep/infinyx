import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
const IRAN_IBAN = /^IR[0-9]{24}$/u;

export function isValidIranianIban(value: string): boolean {
  if (!IRAN_IBAN.test(value)) return false;
  const rearranged = value.slice(4) + "1827" + value.slice(2, 4);
  let remainder = 0;
  for (const digit of rearranged) {
    remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}

function tenantSelector(request: Request, response: Response): string | null {
  const value = request.query.tenantId;
  if (typeof value !== "string" || !value.trim() || value.length > 256 || CONTROL.test(value)) {
    response.status(400).json({ error: "invalid_tenant_selector" });
    return null;
  }
  return value;
}

function bodyObject(request: Request): Record<string, unknown> | null {
  const value: unknown = request.body;
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

function operationError(response: Response, error: unknown): void {
  if (error instanceof TenantAuthorizationError) response.status(404).json({ error: "tenant_not_found" });
  else if (error instanceof TenantPersistenceError) response.status(503).json({ error: "tenant_service_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}

function maskIban(value: string): string {
  return value.slice(0, 4) + "*".repeat(18) + value.slice(-4);
}

/** Seller-managed bank instructions. A submitted account is never displayed as payable until independently verified. */
export function createRinovyxPaymentInstructionRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  router.get("/store/payment-instructions", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "tenant.settings.manage",
      audit: { sink: auditSink, correlationId: randomUUID() },
      execute: tx => tx.query<{
        payment_instruction_id: string; version: number; beneficiary_name: string;
        iban: string; bank_name: string | null; status: string; created_at: Date | string;
      }>(
        `SELECT payment_instruction_id::text, version, beneficiary_name, iban,
                bank_name, status, created_at
           FROM rinovyx_seller_payment_instructions
          WHERE tenant_id = $1 ORDER BY version DESC LIMIT 10`,
        [tenantId]
      )
    }).then(rows => response.status(200).json({
      instructions: rows.map(row => ({
        paymentInstructionId: row.payment_instruction_id,
        version: row.version,
        beneficiaryName: row.beneficiary_name,
        ibanMasked: maskIban(row.iban),
        bankName: row.bank_name,
        status: row.status,
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : new Date(row.created_at).toISOString()
      }))
    })).catch(error => operationError(response, error));
  });

  router.post("/store/payment-instructions", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    const body = bodyObject(request);
    if (!body || Object.keys(body).some(key => !["beneficiaryName", "iban", "bankName"].includes(key))) {
      response.status(400).json({ error: "invalid_payment_instruction" }); return;
    }
    const beneficiaryName = typeof body.beneficiaryName === "string" ? body.beneficiaryName.trim() : "";
    const iban = typeof body.iban === "string" ? body.iban.replace(/[\s-]/gu, "").toUpperCase() : "";
    const bankName = body.bankName === undefined || body.bankName === null
      ? null : typeof body.bankName === "string" ? body.bankName.trim() : undefined;
    if (beneficiaryName.length < 2 || beneficiaryName.length > 160 || CONTROL.test(beneficiaryName) ||
        !isValidIranianIban(iban) || bankName === undefined ||
        (bankName !== null && (bankName.length < 2 || bankName.length > 120 || CONTROL.test(bankName)))) {
      response.status(400).json({ error: "invalid_payment_instruction" }); return;
    }

    const paymentInstructionId = randomUUID();
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "tenant.settings.manage",
      audit: { sink: auditSink, correlationId },
      execute: async tx => {
        await tx.query("SELECT id FROM tenants WHERE id = $1 FOR UPDATE", [tenantId]);
        const current = await tx.query<{ version: number }>(
          "SELECT COALESCE(MAX(version), 0)::int AS version FROM rinovyx_seller_payment_instructions WHERE tenant_id = $1",
          [tenantId]
        );
        const version = (current[0]?.version ?? 0) + 1;
        await tx.query(
          `INSERT INTO rinovyx_seller_payment_instructions
             (payment_instruction_id, tenant_id, version, beneficiary_name, iban,
              bank_name, submitted_by_user_id, status)
           VALUES ($1::uuid, $2, $3, $4, $5, $6, $7::uuid, 'pending')`,
          [paymentInstructionId, tenantId, version, beneficiaryName, iban, bankName, principal.userId]
        );
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "seller_payment_instruction", resourceId: paymentInstructionId
        }, tx);
        return version;
      }
    }).then(version => response.status(201).json({
      paymentInstructionId, version, status: "pending",
      message: "اطلاعات حساب ثبت شد و تا تأیید مستقل واحد مالی، برای پرداخت خریدار قابل استفاده نیست."
    })).catch(error => operationError(response, error));
  });

  return router;
}
