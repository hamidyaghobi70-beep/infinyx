import { describe, expect, it } from "vitest";
import { Script } from "node:vm";
import request from "supertest";
import express from "express";
import { app, createApiApp } from "../../src/api/app.js";

describe("HTTP foundation", () => {
  const demoApp = createApiApp({ demoAccessPassword: "test-secret", demoOnly: true });
  it("serves the RINOVYX private alpha dashboard at the root path", async () => {
    const response = await request(app).get("/");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.text).toContain("RINOVYX");
    expect(response.text).toContain("داشبورد فروشگاه");
    expect(response.headers["x-powered-by"]).toBeUndefined();
  });


  it("trusts exactly one reverse-proxy hop for Render request IP handling", () => {
    expect(demoApp.get("trust proxy")).toBe(1);
  });

  it("fails closed and requires credentials for every private demo asset", async () => {
    const [unconfigured, unauthorizedPage, unauthorizedManifest, unauthorizedIcon, unauthorizedWorker, unauthorizedRoot, unauthorizedFinance, health] = await Promise.all([
      request(app).get("/demo"),
      request(demoApp).get("/demo"),
      request(demoApp).get("/demo.webmanifest"),
      request(demoApp).get("/demo-icon.svg"),
      request(demoApp).get("/demo-sw.js"),
      request(demoApp).get("/"),
      request(demoApp).get("/platform/finance"),
      request(demoApp).get("/health")
    ]);

    expect(unconfigured.status).toBe(503);
    for (const response of [unauthorizedPage, unauthorizedManifest, unauthorizedIcon, unauthorizedWorker, unauthorizedRoot, unauthorizedFinance]) {
      expect(response.status).toBe(401);
      expect(response.headers["www-authenticate"]).toContain("RINOVYX Private Demo");
      expect(response.headers["cache-control"]).toBe("no-store");
    }
    expect(health.status).toBe(200);
  });

  it("serves the isolated multilingual RINOVYX demo without enabling live data", async () => {
    const response = await request(demoApp).get("/demo").auth("rinovyx-demo", "test-secret");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.text).toContain("RINOVYX");
    expect(response.text).toContain("نسخه نمایشی");
    expect(response.text).toContain('value="ar"');
    expect(response.text).toContain("هیچ اطلاعاتی به سرور ارسال نمی‌شود");
    expect(response.text).toContain("productNames");
    expect(response.text).toContain("Premium refinement");
    const inlineScript = response.text.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    expect(inlineScript).toBeDefined();
    expect(() => new Script(inlineScript ?? "")).not.toThrow();
    expect(response.headers["x-powered-by"]).toBeUndefined();
  });

  it("serves the installable RINOVYX demo manifest, icon and scoped service worker", async () => {
    const [manifest, icon, worker] = await Promise.all([
      request(demoApp).get("/demo.webmanifest").auth("rinovyx-demo", "test-secret"),
      request(demoApp).get("/demo-icon.svg").auth("rinovyx-demo", "test-secret"),
      request(demoApp).get("/demo-sw.js").auth("rinovyx-demo", "test-secret")
    ]);

    expect(manifest.status).toBe(200);
    expect(manifest.headers["content-type"]).toContain("application/manifest+json");
    expect(manifest.headers["cache-control"]).toBe("no-store");
    const manifestData = JSON.parse(manifest.text) as { start_url: string; display: string; icons: Array<{ src: string }> };
    expect(manifestData.start_url).toBe("/demo");
    expect(manifestData.display).toBe("standalone");
    expect(manifestData.icons[0].src).toBe("/demo-icon.svg");

    expect(icon.status).toBe(200);
    expect(icon.headers["content-type"]).toContain("image/svg+xml");
    expect(icon.headers["cache-control"]).toBe("no-store");
    expect(icon.body.toString("utf8")).toContain("#ff8124");

    expect(worker.status).toBe(200);
    expect(worker.headers["content-type"]).toContain("javascript");
    expect(worker.headers["cache-control"]).toBe("no-store");
    expect(worker.headers["service-worker-allowed"]).toBe("/demo");
    expect(worker.text).toContain('"/demo"');
  });

  it("serves the isolated platform finance console outside the seller dashboard", async () => {
    const response = await request(app).get("/platform/finance");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.text).toContain("امور مالی مستقل پلتفرم");
    expect(response.text).toContain("PLATFORM FINANCE");
    expect(response.headers["x-powered-by"]).toBeUndefined();
  });

  it("mounts optional security middleware before the JSON body parser", async () => {
    const securedApp = createApiApp({
      securityBff: (request, response, next) => {
        if (request.path === "/_security-order") {
          response.status(200).json({ bodyParsed: request.body !== undefined });
          return;
        }
        next();
      }
    });

    const response = await request(securedApp)
      .post("/_security-order")
      .send({ payload: "must not be parsed before security middleware" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ bodyParsed: false });
  });

  it("mounts protected API authentication before the route-owned JSON parser", async () => {
    let bodyWasParsedBeforeAuthentication = false;
    const router = express.Router();
    router.post("/protected", (req, res) => res.status(200).json({ body: req.body }));

    const protectedApp = createApiApp({
      authenticatedApi: {
        middleware: (req, _res, next) => {
          bodyWasParsedBeforeAuthentication = req.body !== undefined;
          next();
        },
        router
      }
    });
    const response = await request(protectedApp)
      .post("/api/protected")
      .send({ payload: "parsed only after authentication" });

    expect(response.status).toBe(200);
    expect(bodyWasParsedBeforeAuthentication).toBe(false);
    expect(response.body).toEqual({ body: { payload: "parsed only after authentication" } });
  });

  it("returns a minimal liveness response", async () => {
    const response = await request(app).get("/health");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
    expect(response.headers["x-powered-by"]).toBeUndefined();
  });

  it("returns a JSON 404 for unknown routes", async () => {
    const response = await request(app).get("/not-a-route");

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "Not found" });
  });
});
