import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Pool } from "pg";
import { createApiApp } from "../../src/api/app.js";
import { createRinovyxBuyerOrderCaseRouter } from "../../src/api/rinovyx-buyer-order-case-router.js";

describe("RINOVYX buyer order case API", () => {
  it("rejects malformed tokens, free-text fields and unknown fields before database access", async () => {
    const query = vi.fn();
    const app = createApiApp({ publicRouter: createRinovyxBuyerOrderCaseRouter({ query } as unknown as Pool) });
    const malformed = await request(app).post("/api/public/storefront/orders/cases")
      .set("Authorization", "Bearer invalid")
      .send({ caseType: "complaint", reasonCode: "product_quality" });
    const mismatchedReason = await request(app).post("/api/public/storefront/orders/cases")
      .set("Authorization", `Bearer ${"a".repeat(64)}`)
      .send({ caseType: "cancellation", reasonCode: "damaged_item" });
    const freeText = await request(app).post("/api/public/storefront/orders/cases")
      .set("Authorization", `Bearer ${"a".repeat(64)}`)
      .send({ caseType: "complaint", reasonCode: "product_quality", message: "Please call me." });
    expect(malformed.status).toBe(400);
    expect(freeText.status).toBe(400);
    expect(mismatchedReason.status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it("submits a token-scoped structured case using only the SHA-256 token hash", async () => {
    const token = "b".repeat(64);
    const query = vi.fn().mockResolvedValue({ rows: [{
      buyer_case: {
        caseId: "00000000-0000-4000-8000-000000000010",
        caseType: "cancellation", reasonCode: "changed_mind", state: "open"
      }
    }] });
    const app = createApiApp({ publicRouter: createRinovyxBuyerOrderCaseRouter({ query } as unknown as Pool) });
    const response = await request(app).post("/api/public/storefront/orders/cases")
      .set("Authorization", `Bearer ${token}`)
      .send({ caseType: "cancellation", reasonCode: "changed_mind" });
    expect(response.status).toBe(201);
    expect(response.body.case.state).toBe("open");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_submit_buyer_order_case($1::bytea, $2, $3) AS buyer_case",
      [expect.any(Buffer), "cancellation", "changed_mind"]
    );
    expect(query.mock.calls[0]?.[1]?.[0]).not.toEqual(Buffer.from(token, "utf8"));
  });

  it("keeps case intake separate from order cancellation and refund execution", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ buyer_case: { error: "cancellation_not_available" } }] });
    const app = createApiApp({ publicRouter: createRinovyxBuyerOrderCaseRouter({ query } as unknown as Pool) });
    const response = await request(app).post("/api/public/storefront/orders/cases")
      .set("Authorization", `Bearer ${"c".repeat(64)}`)
      .send({ caseType: "cancellation", reasonCode: "changed_mind" });
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "cancellation_not_available" });
  });

  it("returns buyer-authorized case history without private contact fields", async () => {
    const token = "d".repeat(64);
    const cases = { cases: [{ caseId: "00000000-0000-4000-8000-000000000010", caseType: "complaint", state: "responded", history: [] }] };
    const query = vi.fn().mockResolvedValue({ rows: [{ buyer_cases: cases }] });
    const app = createApiApp({ publicRouter: createRinovyxBuyerOrderCaseRouter({ query } as unknown as Pool) });
    const response = await request(app).get("/api/public/storefront/orders/cases")
      .set("Authorization", `Bearer ${token}`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual(cases);
    expect(response.body).not.toHaveProperty("buyerEmail");
    expect(response.body).not.toHaveProperty("buyerPhone");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_get_buyer_order_cases($1::bytea) AS buyer_cases",
      [expect.any(Buffer)]
    );
    expect(query.mock.calls[0]?.[1]?.[0]).not.toEqual(Buffer.from(token, "utf8"));
  });
});
