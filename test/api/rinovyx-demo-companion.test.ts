import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApiApp } from "../../src/api/app.js";

const demoPassword = "private-demo-test-password";
const sessionSecret = "rinovyx-demo-session-secret-with-more-than-32-bytes";

async function login(app: ReturnType<typeof createApiApp>): Promise<string> {
  const response = await request(app)
    .post("/auth/login")
    .set("Host", "demo.test")
    .set("Origin", "http://demo.test")
    .type("form")
    .send({ username: "rinovyx-demo", password: demoPassword });
  expect(response.status).toBe(303);
  return (response.headers["set-cookie"]?.[0] ?? "").split(";")[0] ?? "";
}

describe("RINOVYX private demo companion", () => {
  it("keeps the demo companion behind the password session and returns a CSRF token", async () => {
    const app = createApiApp({
      demoAccessPassword: demoPassword,
      demoSessionSecret: sessionSecret,
      demoOnly: true
    });

    const denied = await request(app).get("/demo/auth/session");
    expect(denied.status).toBe(302);
    expect(denied.headers.location).toBe("/login");

    const cookie = await login(app);
    const session = await request(app).get("/demo/auth/session")
      .set("Host", "demo.test")
      .set("Cookie", cookie);

    expect(session.status).toBe(200);
    expect(session.body.authenticated).toBe(true);
    expect(session.body.csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/u);
  });

  it("answers Ario and Rina locally only after same-origin and CSRF validation", async () => {
    const app = createApiApp({
      demoAccessPassword: demoPassword,
      demoSessionSecret: sessionSecret,
      demoOnly: true
    });
    const cookie = await login(app);
    const session = await request(app).get("/demo/auth/session")
      .set("Host", "demo.test")
      .set("Cookie", cookie);
    const csrfToken = session.body.csrfToken as string;

    const deniedCsrf = await request(app).post("/demo/api/companion/turn")
      .set("Host", "demo.test")
      .set("Origin", "http://demo.test")
      .set("Cookie", cookie)
      .set("X-Infinyx-CSRF", "invalid-token")
      .send({ characterId: "ario", message: "سلام" });
    expect(deniedCsrf.status).toBe(403);
    expect(deniedCsrf.body).toEqual({ error: "csrf_failed" });

    const ario = await request(app).post("/demo/api/companion/turn")
      .set("Host", "demo.test")
      .set("Origin", "http://demo.test")
      .set("Cookie", cookie)
      .set("X-Infinyx-CSRF", csrfToken)
      .send({ characterId: "ario", message: "سلام" });
    const rina = await request(app).post("/demo/api/companion/turn")
      .set("Host", "demo.test")
      .set("Origin", "http://demo.test")
      .set("Cookie", cookie)
      .set("X-Infinyx-CSRF", csrfToken)
      .send({ characterId: "rina", message: "سلام" });

    expect(ario.status).toBe(200);
    expect(rina.status).toBe(200);
    expect(ario.body.engine).toBe("local-rules");
    expect(rina.body.engine).toBe("local-rules");
    expect(ario.body.reply).not.toBe(rina.body.reply);
    expect(ario.headers["cache-control"]).toBe("no-store");
  });

  it("rejects cross-origin and extra-field demo companion requests", async () => {
    const app = createApiApp({
      demoAccessPassword: demoPassword,
      demoSessionSecret: sessionSecret,
      demoOnly: true
    });
    const cookie = await login(app);
    const session = await request(app).get("/demo/auth/session")
      .set("Host", "demo.test")
      .set("Cookie", cookie);
    const csrfToken = session.body.csrfToken as string;

    const wrongOrigin = await request(app).post("/demo/api/companion/turn")
      .set("Host", "demo.test")
      .set("Origin", "https://attacker.test")
      .set("Cookie", cookie)
      .set("X-Infinyx-CSRF", csrfToken)
      .send({ characterId: "rina", message: "سلام" });
    const extraField = await request(app).post("/demo/api/companion/turn")
      .set("Host", "demo.test")
      .set("Origin", "http://demo.test")
      .set("Cookie", cookie)
      .set("X-Infinyx-CSRF", csrfToken)
      .send({ characterId: "rina", message: "سلام", accountId: "other-user" });

    expect(wrongOrigin.status).toBe(403);
    expect(wrongOrigin.body).toEqual({ error: "invalid_origin" });
    expect(extraField.status).toBe(400);
    expect(extraField.body).toEqual({ error: "invalid_request" });
  });
});
