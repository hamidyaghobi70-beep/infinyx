import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/server.js";

describe("INFINYX server", () => {
  it("exposes a minimal health endpoint", async () => {
    const response = await request(createApp()).get("/health");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
  });

  it("fails closed when authentication is not configured", async () => {
    const response = await request(createApp())
      .post("/api/chat")
      .send({ messages: [{ role: "user", content: "hello" }] });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "authentication_not_configured" });
  });
});
