import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createPlatformFinanceRouter } from "../../src/api/platform-finance-router.js";

describe("platform finance API boundary", () => {
  it("rejects unauthenticated finance reads before acquiring a database connection", async () => {
    const pool = {
      connect: vi.fn(),
      query: vi.fn()
    };
    const app = express();
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));

    const response = await request(app).get("/finance/settlements");

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated payment queue reads before acquiring a database connection", async () => {
    const pool = {
      connect: vi.fn(),
      query: vi.fn()
    };
    const app = express();
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));

    const response = await request(app).get("/finance/payment-submissions");

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rejects malformed payment identifiers before acquiring a database connection", async () => {
    const pool = {
      connect: vi.fn(),
      query: vi.fn()
    };
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = { userId: "not-a-trusted-principal" };
      next();
    });
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));

    const response = await request(app).get("/finance/payment-submissions/not-a-uuid");

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_payment_submission_id" });
    expect(pool.connect).not.toHaveBeenCalled();
  });
});
