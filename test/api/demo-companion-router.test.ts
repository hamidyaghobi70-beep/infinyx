import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApiApp } from "../../src/api/app.js";

describe("RINOVYX private demo companions", () => {
  const demoApp = createApiApp({
    demoAccessPassword: "demo-test-password",
    demoSessionSecret: "demo-session-secret-with-at-least-32-bytes",
    demoOnly: true
  });

  async function loginCookie(): Promise<string> {
    const login = await request(demoApp)
      .post("/auth/login")
      .set("Host", "demo.test")
      .set("Origin", "http://demo.test")
      .type("form")
      .send({ username: "rinovyx-demo", password: "demo-test-password" });
    expect(login.status).toBe(303);
    return (login.headers["set-cookie"]?.[0] ?? "").split(";")[0] ?? "";
  }

  it("protects the companion page and script with the private demo session", async () => {
    const [page, script] = await Promise.all([
      request(demoApp).get("/demo/companion"),
      request(demoApp).get("/demo/companion.js")
    ]);
    expect(page.status).toBe(302);
    expect(page.headers.location).toBe("/login");
    expect(script.status).toBe(302);
    expect(script.headers.location).toBe("/login");

    const cookie = await loginCookie();
    const [authenticatedPage, authenticatedScript] = await Promise.all([
      request(demoApp).get("/demo/companion").set("Cookie", cookie),
      request(demoApp).get("/demo/companion.js").set("Cookie", cookie)
    ]);
    expect(authenticatedPage.status).toBe(200);
    expect(authenticatedPage.headers["cache-control"]).toBe("no-store");
    expect(authenticatedPage.headers["content-security-policy"]).toContain("script-src 'self'");
    expect(authenticatedPage.text).toContain("همراهان دیجیتال رینوویکس");
    expect(authenticatedPage.text).toContain('data-character="ario"');
    expect(authenticatedPage.text).toContain('data-character="rina"');
    expect(authenticatedScript.status).toBe(200);
    expect(authenticatedScript.headers["cache-control"]).toBe("no-store");
    expect(authenticatedScript.text).toContain("textContent");
    expect(authenticatedScript.text).not.toContain("localStorage");
    expect(authenticatedScript.text).not.toContain("innerHTML");
  });

  it("returns distinct local replies for Ario and Rina without external model access", async () => {
    const cookie = await loginCookie();
    const [ario, rina] = await Promise.all([
      request(demoApp).post("/demo/api/companion/turn")
        .set("Host", "demo.test").set("Origin", "http://demo.test").set("Cookie", cookie)
        .send({ characterId: "ario", message: "سلام" }),
      request(demoApp).post("/demo/api/companion/turn")
        .set("Host", "demo.test").set("Origin", "http://demo.test").set("Cookie", cookie)
        .send({ characterId: "rina", message: "سلام" })
    ]);
    expect(ario.status).toBe(200);
    expect(rina.status).toBe(200);
    expect(ario.body.engine).toBe("local-rules");
    expect(rina.body.engine).toBe("local-rules");
    expect(ario.body.reply).not.toBe(rina.body.reply);
    expect(ario.body.characterName).toBe("آریو");
    expect(rina.body.characterName).toBe("رینا");
    expect(ario.headers["cache-control"]).toBe("no-store");
    expect(ario.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("rejects cross-origin, unknown-field, and malformed companion requests", async () => {
    const cookie = await loginCookie();
    const [wrongOrigin, unknownField, invalidCharacter, emptyMessage] = await Promise.all([
      request(demoApp).post("/demo/api/companion/turn")
        .set("Host", "demo.test").set("Origin", "https://attacker.test").set("Cookie", cookie)
        .send({ characterId: "ario", message: "سلام" }),
      request(demoApp).post("/demo/api/companion/turn")
        .set("Host", "demo.test").set("Origin", "http://demo.test").set("Cookie", cookie)
        .send({ characterId: "ario", message: "سلام", extra: true }),
      request(demoApp).post("/demo/api/companion/turn")
        .set("Host", "demo.test").set("Origin", "http://demo.test").set("Cookie", cookie)
        .send({ characterId: "unknown", message: "سلام" }),
      request(demoApp).post("/demo/api/companion/turn")
        .set("Host", "demo.test").set("Origin", "http://demo.test").set("Cookie", cookie)
        .send({ characterId: "rina", message: "   " })
    ]);
    expect(wrongOrigin.status).toBe(403);
    expect(unknownField.status).toBe(400);
    expect(invalidCharacter.status).toBe(400);
    expect(emptyMessage.status).toBe(400);
  });

  it("does not allow unauthenticated callers to reach the companion endpoint", async () => {
    const response = await request(demoApp)
      .post("/demo/api/companion/turn")
      .set("Host", "demo.test")
      .set("Origin", "http://demo.test")
      .send({ characterId: "rina", message: "سلام" });
    expect(response.status).toBe(302);
    expect(response.headers.location).toBe("/login");
  });
});
