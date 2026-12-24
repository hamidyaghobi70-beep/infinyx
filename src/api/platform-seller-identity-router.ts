import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool, PoolClient } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { authorizePlatformPermission } from "../security/platform-authorization.js";
import { isFreshPlatformFinanceMfa, type PlatformFinanceMfaPolicy } from "../security/mfa-assurance.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const TENANT_ID = /^[A-Za-z0-9._:-]{1,256}$/u;
const DIGEST = /^[a-f0-9]{64}$/u;
const PERMISSION = "platform.seller.identity.verify" as const;

export function createPlatformSellerIdentityRouter(
  pool: Pool,
  mfaPolicy?: PlatformFinanceMfaPolicy,
  now: () => Date = () => new Date()
): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  router.use((_request, response, next) => {
    response.set("Cache-Control", "no-store");
    response.set("X-Content-Type-Options", "nosniff");
    next();
  });

  router.post("/seller-identity-verifications", async (request: Request, response: Response): Promise<void> => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const body = request.body && typeof request.body === "object" && !Array.isArray(request.body)
      ? request.body as Record<string, unknown> : null;
    if (!body || Object.keys(body).sort().join(",") !==
        ["evidenceReferenceDigest", "sellerUserId", "tenantId"].sort().join(",") ||
        typeof body.tenantId !== "string" || !TENANT_ID.test(body.tenantId) ||
        typeof body.sellerUserId !== "string" || !UUID.test(body.sellerUserId) ||
        typeof body.evidenceReferenceDigest !== "string" || !DIGEST.test(body.evidenceReferenceDigest) ||
        body.sellerUserId === principal.userId) {
      response.status(400).json({ error: "invalid_seller_identity_verification" });
      return;
    }
    if (!isFreshPlatformFinanceMfa(principal.mfaAssurance, mfaPolicy, now())) {
      response.status(403).json({ error: "fresh_platform_mfa_required" });
      return;
    }

    let client: PoolClient;
    try {
      client = await pool.connect();
    } catch {
      response.status(503).json({ error: "seller_identity_verification_unavailable" });
      return;
    }
    let transactionOpen = false;
    try {
      await client.query("BEGIN");
      transactionOpen = true;
      await client.query("SELECT set_config('app.tenant_id', '', true)");
      await client.query("SELECT set_config('app.user_id', $1, true)", [principal.userId]);
      const authorization = await authorizePlatformPermission(client, principal, PERMISSION);
      if (!authorization.allowed) {
        const reason = authorization.reason === "staff_inactive" ? "account_inactive"
          : authorization.reason === "permission_missing" ? "permission_missing" : "policy_rejected";
        await client.query(
          "SELECT public.platform_record_authorization_denial($1::uuid,$2,$3)",
          [principal.userId, PERMISSION, reason]
        );
        await client.query("COMMIT");
        transactionOpen = false;
        response.status(404).json({ error: "platform_resource_not_found" });
        return;
      }
      /* authorization succeeded; execute the narrowly scoped database writer */
      if (false) {
        await client.query("ROLLBACK");
      }
      const verificationRef = randomUUID();
      const result = await client.query<{ result: { kind?: string; verificationRef?: string; verifiedAt?: string } }>(
        "SELECT public.platform_record_seller_identity_verification($1::uuid,$2,$3::uuid,$4,$5,$6) AS result",
        [principal.userId, body.tenantId, body.sellerUserId, verificationRef,
          "manual_document_review", body.evidenceReferenceDigest]
      );
      await client.query("COMMIT");
      transactionOpen = false;
      const recorded = result.rows[0]?.result;
      if (recorded?.kind !== "verified") {
        response.status(409).json({ error: "seller_identity_verification_not_recorded" });
        return;
      }
      response.status(201).json({
        verificationRef: recorded.verificationRef,
        verifiedAt: recorded.verifiedAt
      });
    } catch (error) {
      if (transactionOpen) {
        try {
          await client.query("ROLLBACK");
          transactionOpen = false;
        } catch {
          // Release the uncertain connection as failed below.
        }
      }
      const code = (error as { code?: unknown })?.code;
      if (code === "42501") response.status(404).json({ error: "platform_resource_not_found" });
      else if (code === "23505") response.status(409).json({ error: "seller_identity_verification_already_recorded" });
      else if (code === "22023") response.status(400).json({ error: "invalid_seller_identity_verification" });
      else response.status(503).json({ error: "seller_identity_verification_unavailable" });
    } finally {
      client.release(transactionOpen ? new Error("Uncertain seller identity verification transaction") : undefined);
    }
  });

  return router;
}
