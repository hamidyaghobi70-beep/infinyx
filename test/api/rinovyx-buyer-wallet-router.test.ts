import { createHash } from "node:crypto";
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { createRinovyxBuyerWalletRouter } from "../../src/api/rinovyx-buyer-wallet-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const userId = "00000000-0000-4000-8000-000000000001";

async function app(pool: Pool, authenticated = true) {
  const instance = express();
  instance.use(express.json());
  if (authenticated) {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "rinovyx-buyer-wallet-test", userId
    });
    instance.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
  }
  instance.use(createRinovyxBuyerWalletRouter(pool));
  return instance;
}

function poolWith(summary: unknown, entries: unknown[] = [], claimResult: unknown = { kind: "claimed" }, offers: unknown[] = [], quote: unknown = null, checkout: unknown = null) {
  const query = vi.fn(async (sql: string, _params?: readonly unknown[]) => {
    if (sql === "SELECT public.rinovyx_get_buyer_wallet_summary() AS wallet") {
      return { rows: [{ wallet: summary }] };
    }
    if (sql.includes("rinovyx_list_buyer_wallet_entries")) {
      return { rows: [{ entries }] };
    }
    if (sql === "SELECT public.rinovyx_get_buyer_fee_checkout_quote($1::uuid) AS quote") {
      return { rows: [{ quote }] };
    }
    if (sql === "SELECT public.rinovyx_create_buyer_fee_checkout($1::uuid,$2::bigint,$3::bytea,$4::text) AS checkout") {
      return { rows: [{ checkout }] };
    }
    if (sql === "SELECT public.rinovyx_list_buyer_wallet_credit_offers() AS offers") {
      return { rows: [{ offers }] };
    }
    if (sql.includes("rinovyx_claim_public_order_for_buyer")) {
      return { rows: [{ result: claimResult }] };
    }
    return { rows: [] };
  });
  const client = {
    query,
    release: vi.fn()
  };
  return {
    pool: { connect: vi.fn().mockResolvedValue(client), query } as unknown as Pool,
    client,
    query
  };
}

const emptySummary = {
  currencyCode: "IRR", currencyMinorUnitExponent: 0, status: "active",
  totalGrantedMinorUnits: "0", totalRedeemedMinorUnits: "0",
  reservedMinorUnits: "0", availableMinorUnits: "0",
  walletVersion: 0, createdAt: "2026-12-24T10:00:00.000Z"
};

describe("RINOVYX authenticated buyer wallet API", () => {
  it("requires a verified authenticated principal", async () => {
    const { pool, query } = poolWith(emptySummary);
    const response = await request(await app(pool, false)).get("/buyer/wallet");
    expect(response.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it("requires authentication before accepting an order claim", async () => {
    const { pool, query } = poolWith(emptySummary);
    const response = await request(await app(pool, false))
      .post("/buyer/orders/00000000-0000-4000-8000-000000000099/claim")
      .send({ deliveryConfirmationToken: "a".repeat(64) });
    expect(response.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects malformed order claim credentials before opening a database connection", async () => {
    const { pool } = poolWith(emptySummary);
    const response = await request(await app(pool))
      .post("/buyer/orders/not-a-uuid/claim")
      .send({ deliveryConfirmationToken: "not-a-token" });
    expect(response.status).toBe(400);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("claims a guest order using the SHA-256 digest of its bearer credential", async () => {
    const { pool, query } = poolWith(emptySummary, [], { kind: "claimed" });
    const token = "ab".repeat(32);
    const response = await request(await app(pool))
      .post("/buyer/orders/00000000-0000-4000-8000-000000000099/claim")
      .send({ deliveryConfirmationToken: token });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ kind: "claimed" });
    const claimCall = query.mock.calls.find(([sql]) =>
      String(sql).includes("rinovyx_claim_public_order_for_buyer")
    );
    expect(claimCall?.[1]?.[0]).toBe("00000000-0000-4000-8000-000000000099");
    expect(Buffer.isBuffer(claimCall?.[1]?.[1])).toBe(true);
    expect((claimCall?.[1]?.[1] as Buffer).toString("hex")).toBe(
      createHash("sha256").update(token, "utf8").digest("hex")
    );
  });

  it("does not reveal whether another buyer has already claimed an order", async () => {
    const { pool } = poolWith(emptySummary, [], { kind: "already_claimed" });
    const response = await request(await app(pool))
      .post("/buyer/orders/00000000-0000-4000-8000-000000000099/claim")
      .send({ deliveryConfirmationToken: "cd".repeat(32) });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ kind: "already_claimed" });
  });

  it("requires authentication before reading a fee checkout quote", async () => {
    const { pool, query } = poolWith(emptySummary);
    const response = await request(await app(pool, false))
      .get("/buyer/orders/00000000-0000-4000-8000-000000000099/fee-checkout-quote");
    expect(response.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects malformed fee quote order identifiers before opening a database connection", async () => {
    const { pool } = poolWith(emptySummary);
    const response = await request(await app(pool))
      .get("/buyer/orders/not-a-uuid/fee-checkout-quote");
    expect(response.status).toBe(400);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("returns a server-calculated quote only for the authenticated buyer's claimed order", async () => {
    const quote = {
      kind: "quote", orderId: "00000000-0000-4000-8000-000000000099",
      currencyCode: "IRR", currencyMinorUnitExponent: 0,
      grossFeeMinorUnits: "70000", availableCreditMinorUnits: "25000",
      maxCreditApplicableMinorUnits: "25000", remainingFeeIfAppliedMinorUnits: "45000"
    };
    const { pool, query } = poolWith(emptySummary, [], { kind: "claimed" }, [], quote);
    const response = await request(await app(pool))
      .get("/buyer/orders/00000000-0000-4000-8000-000000000099/fee-checkout-quote");
    expect(response.status).toBe(200);
    const expectedDigest = createHash("sha256").update([
      "rinovyx-buyer-fee-checkout-v1",
      userId,
      quote.orderId,
      quote.currencyCode,
      String(quote.currencyMinorUnitExponent),
      quote.grossFeeMinorUnits,
      quote.availableCreditMinorUnits,
      quote.maxCreditApplicableMinorUnits,
      quote.remainingFeeIfAppliedMinorUnits
    ].join("\n"), "utf8").digest("hex");
    expect(response.body).toEqual({
      quote: { ...quote, policyVersion: "buyer-fee-checkout-v1", quoteDigest: expectedDigest }
    });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_get_buyer_fee_checkout_quote($1::uuid) AS quote",
      ["00000000-0000-4000-8000-000000000099"]
    );
  });

  it("does not reveal quotes for orders not securely claimed by the current buyer", async () => {
    const { pool } = poolWith(emptySummary, [], { kind: "claimed" }, [], { kind: "not_found" });
    const response = await request(await app(pool))
      .get("/buyer/orders/00000000-0000-4000-8000-000000000099/fee-checkout-quote");
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "claimed_buyer_order_not_found" });
  });

  it("rejects inconsistent fee quote arithmetic and unsupported currencies", async () => {
    const invalid = [
      { kind: "quote", orderId: "00000000-0000-4000-8000-000000000099", currencyCode: "IRR", currencyMinorUnitExponent: 0, grossFeeMinorUnits: "70000", availableCreditMinorUnits: "25000", maxCreditApplicableMinorUnits: "25000", remainingFeeIfAppliedMinorUnits: "44000" },
      { kind: "quote", orderId: "00000000-0000-4000-8000-000000000099", currencyCode: "USD", currencyMinorUnitExponent: 2, grossFeeMinorUnits: "70000", availableCreditMinorUnits: "25000", maxCreditApplicableMinorUnits: "25000", remainingFeeIfAppliedMinorUnits: "45000" }
    ];
    for (const quote of invalid) {
      const { pool } = poolWith(emptySummary, [], { kind: "claimed" }, [], quote);
      const response = await request(await app(pool))
        .get("/buyer/orders/00000000-0000-4000-8000-000000000099/fee-checkout-quote");
      expect(response.status).toBe(503);
    }
  });

  it("does not expose a fee quote after the order fee has already been paid", async () => {
    const { pool } = poolWith(emptySummary, [], { kind: "claimed" }, [], { kind: "already_paid" });
    const response = await request(await app(pool))
      .get("/buyer/orders/00000000-0000-4000-8000-000000000099/fee-checkout-quote");
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "buyer_order_fee_already_paid" });
  });

  it("requires authentication before creating a fee checkout", async () => {
    const { pool, query } = poolWith(emptySummary);
    const response = await request(await app(pool, false))
      .post("/buyer/orders/00000000-0000-4000-8000-000000000099/fee-checkouts")
      .set("Idempotency-Key", "fee-checkout-idempotency-key-0001")
      .send({ walletCreditMinorUnits: "1000", quoteDigest: "a".repeat(64) });
    expect(response.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects malformed fee checkout inputs before opening a database connection", async () => {
    const { pool } = poolWith(emptySummary);
    const response = await request(await app(pool))
      .post("/buyer/orders/not-a-uuid/fee-checkouts")
      .set("Idempotency-Key", "short")
      .send({ walletCreditMinorUnits: "-1", quoteDigest: "invalid" });
    expect(response.status).toBe(400);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("atomically requests a buyer-bound internal credit reservation using the server quote digest", async () => {
    const orderId = "00000000-0000-4000-8000-000000000099";
    const digest = "ab".repeat(32);
    const idempotencyKey = "fee-checkout-idempotency-key-0001";
    const checkout = {
      kind: "created",
      checkoutId: "00000000-0000-4000-8000-000000000201",
      orderId,
      grossFeeMinorUnits: "70000",
      walletCreditMinorUnits: "25000",
      cashRemainderMinorUnits: "45000",
      state: "wallet_reserved",
      reservationId: "00000000-0000-4000-8000-000000000202",
      expiresAt: "2026-12-24T10:15:00.000Z"
    };
    const { pool, query } = poolWith(emptySummary, [], { kind: "claimed" }, [], null, checkout);
    const response = await request(await app(pool))
      .post(`/buyer/orders/${orderId}/fee-checkouts`)
      .set("Idempotency-Key", idempotencyKey)
      .send({ walletCreditMinorUnits: "25000", quoteDigest: digest });
    expect(response.status).toBe(201);
    expect(response.body.checkout).toMatchObject({
      ...checkout,
      currencyCode: "IRR",
      currencyMinorUnitExponent: 0,
      walletCreditPurpose: "RINOVYX_PLATFORM_FEE_ONLY",
      externalPaymentConnected: false,
      walletCreditCaptured: false
    });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_create_buyer_fee_checkout($1::uuid,$2::bigint,$3::bytea,$4::text) AS checkout",
      [orderId, "25000", Buffer.from(digest, "hex"), idempotencyKey]
    );
  });

  it("replays an existing checkout idempotently and reports captured state without duplicating a reservation", async () => {
    const orderId = "00000000-0000-4000-8000-000000000099";
    const checkout = {
      kind: "existing",
      checkoutId: "00000000-0000-4000-8000-000000000204",
      orderId,
      grossFeeMinorUnits: "70000",
      walletCreditMinorUnits: "25000",
      cashRemainderMinorUnits: "45000",
      state: "completed",
      reservationId: "00000000-0000-4000-8000-000000000205",
      expiresAt: "2026-12-24T10:15:00.000Z"
    };
    const { pool, query } = poolWith(emptySummary, [], { kind: "claimed" }, [], null, checkout);
    const response = await request(await app(pool))
      .post(`/buyer/orders/${orderId}/fee-checkouts`)
      .set("Idempotency-Key", "fee-checkout-idempotency-key-0004")
      .send({ walletCreditMinorUnits: "25000", quoteDigest: "ef".repeat(32) });
    expect(response.status).toBe(200);
    expect(response.body.checkout).toMatchObject({
      kind: "existing",
      state: "completed",
      walletCreditCaptured: true,
      externalPaymentConnected: false
    });
    expect(query).toHaveBeenCalledTimes(4);
  });

  it("supports a full-cash checkout snapshot without creating a wallet reservation", async () => {
    const orderId = "00000000-0000-4000-8000-000000000099";
    const checkout = {
      kind: "created",
      checkoutId: "00000000-0000-4000-8000-000000000203",
      orderId,
      grossFeeMinorUnits: "70000",
      walletCreditMinorUnits: "0",
      cashRemainderMinorUnits: "70000",
      state: "created",
      reservationId: null,
      expiresAt: "2026-12-24T10:15:00.000Z"
    };
    const { pool } = poolWith(emptySummary, [], { kind: "claimed" }, [], null, checkout);
    const response = await request(await app(pool))
      .post(`/buyer/orders/${orderId}/fee-checkouts`)
      .set("Idempotency-Key", "fee-checkout-idempotency-key-0002")
      .send({ walletCreditMinorUnits: "0", quoteDigest: "cd".repeat(32) });
    expect(response.status).toBe(201);
    expect(response.body.checkout).toMatchObject({
      state: "created",
      reservationId: null,
      walletCreditCaptured: false,
      externalPaymentConnected: false
    });
  });

  it("rejects a stale quote without exposing a checkout", async () => {
    const { pool } = poolWith(emptySummary, [], { kind: "claimed" }, [], null, { kind: "quote_changed" });
    const response = await request(await app(pool))
      .post("/buyer/orders/00000000-0000-4000-8000-000000000099/fee-checkouts")
      .set("Idempotency-Key", "fee-checkout-idempotency-key-0003")
      .send({ walletCreditMinorUnits: "1000", quoteDigest: "ef".repeat(32) });
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "buyer_fee_quote_changed" });
  });

  it("returns only the current buyer wallet and a zero-balance account", async () => {
    const { pool, client, query } = poolWith(emptySummary);
    const response = await request(await app(pool)).get("/buyer/wallet");
    expect(response.status).toBe(200);
    expect(response.body.wallet.availableMinorUnits).toBe("0");
    expect(response.body.wallet.availableToman).toBe("0");
    expect(response.body.wallet.displayCurrency).toBe("TOMAN");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(query).toHaveBeenCalledWith("SELECT set_config('app.user_id', $1, true)", [userId]);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it("preserves rial precision when displaying the balance in toman", async () => {
    const { pool } = poolWith({
      ...emptySummary, totalGrantedMinorUnits: "12345", availableMinorUnits: "12345"
    });
    const response = await request(await app(pool)).get("/buyer/wallet");
    expect(response.status).toBe(200);
    expect(response.body.wallet.availableToman).toBe("1234.5");
    expect(response.body.wallet.availableMinorUnits).toBe("12345");
  });

  it("rejects malformed persisted wallet summaries and fails closed", async () => {
    const { pool } = poolWith({ ...emptySummary, availableMinorUnits: "-1" });
    const response = await request(await app(pool)).get("/buyer/wallet");
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "buyer_wallet_unavailable" });
  });

  it("fails closed when the persisted wallet totals do not reconcile", async () => {
    const { pool } = poolWith({
      ...emptySummary,
      totalGrantedMinorUnits: "1000",
      availableMinorUnits: "999"
    });
    const response = await request(await app(pool)).get("/buyer/wallet");
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "buyer_wallet_unavailable" });
  });

  it("returns only approved credit offers belonging to the authenticated buyer", async () => {
    const offers = [{
      approvalId: "00000000-0000-4000-8000-000000000101",
      orderId: "00000000-0000-4000-8000-000000000102",
      amountMinorUnits: "70000", currencyCode: "IRR",
      policyVersion: "buyer-fee-credit-v1", approvedAt: "2026-12-24T10:00:00.000Z"
    }];
    const { pool, query } = poolWith(emptySummary, [], { kind: "claimed" }, offers);
    const response = await request(await app(pool)).get("/buyer/wallet/credit-offers");
    expect(response.status).toBe(200);
    expect(response.body.offers).toEqual(offers);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(query).toHaveBeenCalledWith(
      "SELECT set_config('app.user_id', $1, true)", [userId]
    );
  });

  it("requires authentication before reading wallet credit offers", async () => {
    const { pool, query } = poolWith(emptySummary);
    const response = await request(await app(pool, false)).get("/buyer/wallet/credit-offers");
    expect(response.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it("validates history limits before opening a database connection", async () => {
    const { pool } = poolWith(emptySummary);
    const response = await request(await app(pool)).get("/buyer/wallet/entries?limit=101");
    expect(response.status).toBe(400);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("returns bounded ledger history under the authenticated buyer context", async () => {
    const entries = [{ entryId: "entry-1", type: "credit_granted", amountMinorUnits: "70000" }];
    const { pool, query } = poolWith(emptySummary, entries);
    const response = await request(await app(pool)).get("/buyer/wallet/entries?limit=20");
    expect(response.status).toBe(200);
    expect(response.body.entries).toEqual(entries);
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_list_buyer_wallet_entries($1::integer) AS entries", [20]
    );
  });

  it("keeps all wallet mutation and seller-balance routes unavailable until the complete fee-checkout gate is implemented", async () => {
    const { pool } = poolWith(emptySummary);
    const server = await app(pool);
    const mutations = await Promise.all([
      request(server).post("/buyer/wallet/credit").send({ amount: 999999 }),
      request(server).post("/buyer/wallet/redeem").send({ amount: 1 }),
      request(server).post("/buyer/wallet/reservations").send({ orderId: "x", amount: 1 }),
      request(server).post("/buyer/wallet/capture").send({ reservationId: "x" }),
      request(server).post("/buyer/wallet/release").send({ reservationId: "x" }),
      request(server).delete("/buyer/wallet/entries/entry-1"),
      request(server).get("/seller/wallet")
    ]);
    expect(mutations.map(result => result.status)).toEqual([404, 404, 404, 404, 404, 404, 404]);
    expect(pool.connect).not.toHaveBeenCalled();
  });
});
