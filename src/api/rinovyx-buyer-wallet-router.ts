import { createHash } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool, PoolClient } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";

// The reservation engine is implemented but intentionally closed until the
// complete cash-remainder, capture, accounting, refund and seller-confirmation
// vertical slice is independently tested and authorized.
const BUYER_FEE_CHECKOUT_RESERVATION_ENABLED = false;
const BUYER_FEE_CASH_DECLARATION_ENABLED = false;
const BUYER_FEE_CHECKOUT_CAPTURE_ENABLED = false;

interface WalletSummary {
  readonly currencyCode: "IRR";
  readonly currencyMinorUnitExponent: 0;
  readonly status: "active" | "frozen" | "closed";
  readonly totalGrantedMinorUnits: string;
  readonly totalRedeemedMinorUnits: string;
  readonly reservedMinorUnits: string;
  readonly availableMinorUnits: string;
  readonly walletVersion: number;
  readonly createdAt: string | Date;
}

function fail(response: Response): void {
  response.status(503).json({ error: "buyer_wallet_unavailable" });
}

async function withBuyerContext<T>(
  pool: Pool,
  userId: string,
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  let open = false;
  let destroy = false;
  try {
    await client.query("BEGIN");
    open = true;
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const result = await work(client);
    await client.query("COMMIT");
    open = false;
    return result;
  } catch (error) {
    if (open) {
      try { await client.query("ROLLBACK"); } catch { destroy = true; }
    }
    throw error;
  } finally {
    client.release(destroy);
  }
}

/**
 * Authenticated buyer-only wallet reads. The identity comes exclusively from
 * the verified web-session principal; clients cannot select another buyer.
 * Mutating wallet operations are intentionally not exposed until refund
 * remedy election and checkout capture are integrated.
 */
export function createRinovyxBuyerWalletRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();

  router.post("/buyer/orders/:orderId/claim", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Pragma", "no-cache");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const orderId = request.params.orderId;
    const token = request.body && typeof request.body === "object"
      ? (request.body as Record<string, unknown>).deliveryConfirmationToken
      : undefined;
    if (typeof orderId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(orderId) ||
        typeof token !== "string" || !/^[a-f0-9]{64}$/u.test(token)) {
      response.status(400).json({ error: "invalid_order_claim" });
      return;
    }
    const tokenHash = createHash("sha256").update(token, "utf8").digest();
    void withBuyerContext(pool, principal.userId, async client => {
      const result = await client.query<{ result: { kind?: string } | null }>(
        "SELECT public.rinovyx_claim_public_order_for_buyer($1::uuid, $2::bytea) AS result",
        [orderId, tokenHash]
      );
      return result.rows[0]?.result;
    }).then(result => {
      if (result?.kind === "claimed" || result?.kind === "already_claimed") {
        response.status(200).json({ kind: result.kind });
      } else if (result?.kind === "not_found_or_expired") {
        response.status(404).json({ error: "order_claim_not_found_or_expired" });
      } else {
        fail(response);
      }
    }).catch(() => fail(response));
  });

  router.get("/buyer/orders/:orderId/fee-checkout-quote", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Pragma", "no-cache");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const orderId = request.params.orderId;
    if (typeof orderId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(orderId)) {
      response.status(400).json({ error: "invalid_order_id" });
      return;
    }
    void withBuyerContext(pool, principal.userId, async client => {
      const result = await client.query<{ quote: Record<string, unknown> | null }>(
        "SELECT public.rinovyx_get_buyer_fee_checkout_quote($1::uuid) AS quote",
        [orderId]
      );
      const quote = result.rows[0]?.quote;
      if (!quote || typeof quote !== "object" || typeof quote.kind !== "string") {
        throw new Error("Invalid persisted buyer fee checkout quote");
      }
      return quote;
    }).then(quote => {
      if (quote.kind === "not_found") {
        response.status(404).json({ error: "claimed_buyer_order_not_found" });
        return;
      }
      if (quote.kind === "already_paid") {
        response.status(409).json({ error: "buyer_order_fee_already_paid" });
        return;
      }
      if (quote.kind === "fee_snapshot_unavailable") {
        response.status(409).json({ error: "buyer_order_fee_snapshot_unavailable" });
        return;
      }
      if (quote.kind !== "quote" || quote.orderId !== orderId ||
          quote.currencyCode !== "IRR" || quote.currencyMinorUnitExponent !== 0 ||
          !["grossFeeMinorUnits", "availableCreditMinorUnits",
            "maxCreditApplicableMinorUnits", "remainingFeeIfAppliedMinorUnits"]
            .every(key => typeof quote[key] === "string" && /^[0-9]{1,15}$/u.test(quote[key] as string))) {
        fail(response);
        return;
      }
      const gross = BigInt(quote.grossFeeMinorUnits as string);
      const available = BigInt(quote.availableCreditMinorUnits as string);
      const applicable = BigInt(quote.maxCreditApplicableMinorUnits as string);
      const remaining = BigInt(quote.remainingFeeIfAppliedMinorUnits as string);
      if (gross <= 0n || applicable > gross || applicable > available ||
          remaining !== gross - applicable) {
        fail(response);
        return;
      }
      // This fingerprint is a stale-quote detector, not an authorization token.
      // The eventual checkout executor must independently recompute every amount
      // under row locks before reserving any internal credit.
      const quoteDigest = createHash("sha256").update([
        "rinovyx-buyer-fee-checkout-v1",
        principal.userId,
        orderId,
        quote.currencyCode as string,
        String(quote.currencyMinorUnitExponent),
        quote.grossFeeMinorUnits as string,
        quote.availableCreditMinorUnits as string,
        quote.maxCreditApplicableMinorUnits as string,
        quote.remainingFeeIfAppliedMinorUnits as string
      ].join("\n"), "utf8").digest("hex");
      response.status(200).json({
        quote: {
          ...quote,
          policyVersion: "buyer-fee-checkout-v1",
          quoteDigest
        }
      });
    }).catch(() => fail(response));
  });

  router.post("/buyer/orders/:orderId/fee-checkouts", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Pragma", "no-cache");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const orderId = request.params.orderId;
    const body = request.body && typeof request.body === "object"
      ? request.body as Record<string, unknown>
      : {};
    const walletCredit = body.walletCreditMinorUnits;
    const quoteDigest = body.quoteDigest;
    const idempotencyKey = request.get("Idempotency-Key");
    if (typeof orderId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(orderId) ||
        typeof walletCredit !== "string" || !/^(?:0|[1-9][0-9]{0,14})$/u.test(walletCredit) ||
        typeof quoteDigest !== "string" || !/^[a-f0-9]{64}$/iu.test(quoteDigest) ||
        typeof idempotencyKey !== "string" || !/^[A-Za-z0-9._:-]{32,128}$/u.test(idempotencyKey)) {
      response.status(400).json({ error: "invalid_fee_checkout_request" });
      return;
    }

    if (!BUYER_FEE_CHECKOUT_RESERVATION_ENABLED) {
      response.status(503).json({ error: "buyer_fee_checkout_not_enabled" });
      return;
    }

    void withBuyerContext(pool, principal.userId, async client => {
      const result = await client.query<{ checkout: Record<string, unknown> | null }>(
        "SELECT public.rinovyx_create_buyer_fee_checkout($1::uuid,$2::bigint,$3::bytea,$4::text) AS checkout",
        [orderId, walletCredit, Buffer.from(quoteDigest, "hex"), idempotencyKey]
      );
      const checkout = result.rows[0]?.checkout;
      if (!checkout || typeof checkout !== "object" || typeof checkout.kind !== "string") {
        throw new Error("Invalid persisted buyer fee checkout result");
      }
      return checkout;
    }).then(checkout => {
      if (checkout.kind === "not_found") {
        response.status(404).json({ error: "claimed_buyer_order_not_found" });
        return;
      }
      if (checkout.kind === "already_paid") {
        response.status(409).json({ error: "buyer_order_fee_already_paid" });
        return;
      }
      if (checkout.kind === "order_not_eligible") {
        response.status(409).json({ error: "buyer_order_not_eligible_for_fee_checkout" });
        return;
      }
      if (checkout.kind === "fee_snapshot_unavailable") {
        response.status(409).json({ error: "buyer_order_fee_snapshot_unavailable" });
        return;
      }
      if (checkout.kind === "quote_changed") {
        response.status(409).json({ error: "buyer_fee_quote_changed" });
        return;
      }
      if (checkout.kind === "credit_exceeds_available") {
        response.status(409).json({
          error: "buyer_wallet_credit_exceeds_available",
          maxCreditApplicableMinorUnits: checkout.maxCreditApplicableMinorUnits
        });
        return;
      }
      if (checkout.kind === "active_checkout_exists") {
        response.status(409).json({
          error: "buyer_fee_checkout_already_active",
          checkoutId: checkout.checkoutId
        });
        return;
      }
      if (checkout.kind !== "created" && checkout.kind !== "existing") {
        fail(response);
        return;
      }
      const numericFields = [
        "grossFeeMinorUnits", "walletCreditMinorUnits", "cashRemainderMinorUnits"
      ];
      if (checkout.orderId !== orderId ||
          typeof checkout.checkoutId !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(checkout.checkoutId) ||
          !numericFields.every(key => typeof checkout[key] === "string" && /^[0-9]{1,15}$/u.test(checkout[key] as string)) ||
          !["created", "wallet_reserved", "cash_fee_declared", "cash_fee_verified",
            "wallet_captured", "completed", "cancelled", "expired", "exception"].includes(String(checkout.state)) ||
          typeof checkout.expiresAt !== "string" && !(checkout.expiresAt instanceof Date)) {
        fail(response);
        return;
      }
      const gross = BigInt(checkout.grossFeeMinorUnits as string);
      const wallet = BigInt(checkout.walletCreditMinorUnits as string);
      const cash = BigInt(checkout.cashRemainderMinorUnits as string);
      if (gross <= 0n || wallet + cash !== gross ||
          (wallet === 0n && checkout.reservationId !== null) ||
          (wallet > 0n && typeof checkout.reservationId !== "string")) {
        fail(response);
        return;
      }
      response.status(checkout.kind === "created" ? 201 : 200).json({
        checkout: {
          ...checkout,
          currencyCode: "IRR",
          currencyMinorUnitExponent: 0,
          walletCreditPurpose: "RINOVYX_PLATFORM_FEE_ONLY",
          externalPaymentConnected: false,
          walletCreditCaptured: checkout.state === "wallet_captured" || checkout.state === "completed"
        }
      });
    }).catch((error: unknown) => {
      const code = error && typeof error === "object" && "code" in error
        ? (error as { code?: unknown }).code
        : undefined;
      if (code === "23505") {
        response.status(409).json({ error: "buyer_fee_checkout_conflict" });
      } else {
        fail(response);
      }
    });
  });

  router.post("/buyer/fee-checkouts/:checkoutId/cash-declarations", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Pragma", "no-cache");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const checkoutId = request.params.checkoutId;
    const body = request.body && typeof request.body === "object" && !Array.isArray(request.body)
      ? request.body as Record<string, unknown> : null;
    const transferReference = body?.transferReference;
    const idempotencyKey = request.get("Idempotency-Key");
    if (typeof checkoutId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(checkoutId) ||
        !body || Object.keys(body).length !== 1 || typeof transferReference !== "string" ||
        transferReference.trim().length < 1 || transferReference.length > 160 ||
        /[\u0000-\u001f\u007f-\u009f]/u.test(transferReference) ||
        idempotencyKey === undefined || !/^[A-Za-z0-9._:-]{32,128}$/u.test(idempotencyKey)) {
      response.status(400).json({ error: "invalid_fee_cash_declaration" });
      return;
    }
    if (!BUYER_FEE_CASH_DECLARATION_ENABLED) {
      response.status(503).json({ error: "buyer_fee_cash_declaration_not_enabled" });
      return;
    }
    void withBuyerContext(pool, principal.userId, async client => {
      const result = await client.query<{ declaration: Record<string, unknown> | null }>(
        "SELECT public.rinovyx_declare_buyer_fee_cash_remainder($1::uuid,$2::text,$3::text) AS declaration",
        [checkoutId, transferReference.trim(), idempotencyKey]
      );
      const declaration = result.rows[0]?.declaration;
      if (!declaration || typeof declaration !== "object" || typeof declaration.kind !== "string") {
        throw new Error("Invalid persisted fee cash declaration result");
      }
      if (declaration.kind === "declared" || declaration.kind === "existing") {
        if (typeof declaration.declarationId !== "string" ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(declaration.declarationId) ||
            typeof declaration.amountMinorUnits !== "string" ||
            !/^[1-9][0-9]{0,14}$/u.test(declaration.amountMinorUnits) ||
            declaration.currencyCode !== undefined && declaration.currencyCode !== "IRR" ||
            declaration.status !== "pending" && declaration.status !== "verified" && declaration.status !== "rejected" ||
            declaration.kind === "declared" && (typeof declaration.attemptNumber !== "number" || !Number.isSafeInteger(declaration.attemptNumber) || declaration.attemptNumber < 1)) {
          throw new Error("Malformed persisted fee cash declaration");
        }
      }
      return declaration;
    }).then(declaration => {
      if (declaration.kind === "not_found") response.status(404).json({ error: "buyer_fee_checkout_not_found" });
      else if (declaration.kind === "not_required") response.status(409).json({ error: "fee_cash_remainder_not_required" });
      else if (declaration.kind === "not_declarable" || declaration.kind === "declaration_active") {
        response.status(409).json({ error: "fee_cash_declaration_not_available" });
      } else if (declaration.kind === "declared" || declaration.kind === "existing") {
        response.status(declaration.kind === "declared" ? 201 : 200).json({ declaration });
      } else fail(response);
    }).catch((error: unknown) => {
      const code = error && typeof error === "object" && "code" in error
        ? (error as { code?: unknown }).code
        : undefined;
      if (code === "23505") {
        response.status(409).json({ error: "fee_cash_declaration_idempotency_conflict" });
      } else {
        fail(response);
      }
    });
  });

  router.post("/buyer/fee-checkouts/:checkoutId/capture", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Pragma", "no-cache");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const checkoutId = request.params.checkoutId;
    const body = request.body;
    if (typeof checkoutId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(checkoutId) ||
        (body !== undefined && (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 0))) {
      response.status(400).json({ error: "invalid_fee_checkout_capture" });
      return;
    }
    if (!BUYER_FEE_CHECKOUT_CAPTURE_ENABLED) {
      response.status(503).json({ error: "buyer_fee_checkout_capture_not_enabled" });
      return;
    }
    void withBuyerContext(pool, principal.userId, async client => {
      const result = await client.query<{ capture: Record<string, unknown> | null }>(
        "SELECT public.rinovyx_capture_buyer_fee_checkout($1::uuid) AS capture",
        [checkoutId]
      );
      const capture = result.rows[0]?.capture;
      if (!capture || typeof capture !== "object" || typeof capture.kind !== "string") {
        throw new Error("Invalid persisted fee checkout capture result");
      }
      if (capture.kind === "completed" || capture.kind === "already_completed") {
        for (const key of ["grossFeeMinorUnits", "walletCreditMinorUnits", "cashRemainderMinorUnits"]) {
          if (typeof capture[key] !== "string" || !/^(0|[1-9][0-9]{0,14})$/u.test(capture[key] as string)) {
            throw new Error("Malformed persisted fee checkout capture amounts");
          }
        }
      }
      return capture;
    }).then(capture => {
      if (capture.kind === "not_found" || capture.kind === "order_not_found") {
        response.status(404).json({ error: "buyer_fee_checkout_not_found" });
      } else if (capture.kind === "already_paid" || capture.kind === "order_not_eligible" ||
                 capture.kind === "cash_fee_not_verified" || capture.kind === "checkout_not_capturable") {
        response.status(409).json({ error: "buyer_fee_checkout_not_capturable" });
      } else if (capture.kind === "completed" || capture.kind === "already_completed") {
        response.status(capture.kind === "completed" ? 201 : 200).json({ capture });
      } else {
        fail(response);
      }
    }).catch((error: unknown) => {
      const code = error && typeof error === "object" && "code" in error
        ? (error as { code?: unknown }).code
        : undefined;
      if (code === "23514") response.status(409).json({ error: "buyer_fee_checkout_capture_conflict" });
      else fail(response);
    });
  });

  router.get("/buyer/wallet", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Pragma", "no-cache");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    void withBuyerContext(pool, principal.userId, async client => {
      const result = await client.query<{ wallet: WalletSummary | null }>(
        "SELECT public.rinovyx_get_buyer_wallet_summary() AS wallet"
      );
      const wallet = result.rows[0]?.wallet;
      if (!wallet || wallet.currencyCode !== "IRR" ||
          wallet.currencyMinorUnitExponent !== 0 ||
          !/^\d+$/u.test(wallet.availableMinorUnits) ||
          !/^\d+$/u.test(wallet.totalGrantedMinorUnits) ||
          !/^\d+$/u.test(wallet.totalRedeemedMinorUnits) ||
          !/^\d+$/u.test(wallet.reservedMinorUnits) ||
          !Number.isSafeInteger(wallet.walletVersion) || wallet.walletVersion < 0 ||
          !["active", "frozen", "closed"].includes(wallet.status)) {
        throw new Error("Invalid persisted buyer wallet summary");
      }
      const granted = BigInt(wallet.totalGrantedMinorUnits);
      const redeemed = BigInt(wallet.totalRedeemedMinorUnits);
      const reserved = BigInt(wallet.reservedMinorUnits);
      const available = BigInt(wallet.availableMinorUnits);
      if (granted < 0n || redeemed < 0n || reserved < 0n ||
          available < 0n || available !== granted - redeemed - reserved) {
        throw new Error("Buyer wallet balance does not reconcile to its ledger");
      }
      return wallet;
    }).then(wallet => {
      const availableRial = BigInt(wallet.availableMinorUnits);
      const tomanWhole = availableRial / 10n;
      const tomanRemainder = availableRial % 10n;
      const availableToman = tomanRemainder === 0n
        ? tomanWhole.toString()
        : `${tomanWhole.toString()}.${tomanRemainder.toString()}`;
      response.status(200).json({
        wallet: {
          ...wallet,
          displayCurrency: "TOMAN",
          availableToman
        }
      });
    }).catch(() => fail(response));
  });

  router.get("/buyer/wallet/credit-offers", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Pragma", "no-cache");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    void withBuyerContext(pool, principal.userId, async client => {
      const result = await client.query<{ offers: readonly Record<string, unknown>[] | null }>(
        "SELECT public.rinovyx_list_buyer_wallet_credit_offers() AS offers"
      );
      const offers = result.rows[0]?.offers;
      if (!Array.isArray(offers)) throw new Error("Invalid persisted buyer wallet credit offers");
      for (const offer of offers) {
        if (!offer || typeof offer !== "object" ||
            typeof offer.approvalId !== "string" ||
            typeof offer.orderId !== "string" ||
            typeof offer.amountMinorUnits !== "string" ||
            !/^[1-9][0-9]{0,14}$/u.test(offer.amountMinorUnits) ||
            offer.currencyCode !== "IRR" ||
            typeof offer.policyVersion !== "string") {
          throw new Error("Malformed persisted buyer wallet credit offer");
        }
      }
      return offers;
    }).then(offers => response.status(200).json({ offers }))
      .catch(() => fail(response));
  });

  router.get("/buyer/wallet/entries", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Pragma", "no-cache");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const rawLimit = request.query.limit;
    const limit = rawLimit === undefined ? 50 : Number(rawLimit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      response.status(400).json({ error: "invalid_wallet_history_limit" });
      return;
    }
    void withBuyerContext(pool, principal.userId, async client => {
      const result = await client.query<{ entries: readonly Record<string, unknown>[] | null }>(
        "SELECT public.rinovyx_list_buyer_wallet_entries($1::integer) AS entries",
        [limit]
      );
      const entries = result.rows[0]?.entries;
      if (!Array.isArray(entries)) throw new Error("Invalid persisted buyer wallet history");
      return entries;
    }).then(entries => response.status(200).json({ entries }))
      .catch(() => fail(response));
  });

  return router;
}
