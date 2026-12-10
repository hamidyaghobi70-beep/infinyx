import { describe, expect, it } from "vitest";
import request from "supertest";
import express from "express";
import { app, createApiApp } from "../../src/api/app.js";

describe("HTTP foundation", () => {
  it("serves the RINOVYX private alpha dashboard at the root path", async () => {
    const response = await request(app).get("/");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.text).toContain("RINOVYX");
    expect(response.text).toContain("داشبورد فروشگاه");
    expect(response.headers["x-powered-by"]).toBeUndefined();
  });


  it("serves the public help center for buyers and sellers", async () => {
    const response = await request(app).get("/help");
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.text).toContain("راهنما، قوانین و توضیحات");
    expect(response.text).toContain("راهنمای خریداران");
    expect(response.text).toContain("راهنمای فروشندگان");
    expect(response.text).toContain("حداکثر ۳ محصول");
    expect(response.text).toContain("طبق سیاست V0.1، هزینه ارسال برای خریدار صفر است");
    expect(response.text).toContain("فضای ذخیره‌سازی نامحدود و رایگان ارائه نمی‌شود");
    expect(response.text).toContain("به سرویس هوش مصنوعی خارجی متصل نیست");
    expect(response.text).toContain("مبلغ خالص کالای واقعاً دریافت‌شده پس از تخفیف");
    expect(response.text).toContain("ناشناس‌ماندن کامل در این روش تضمین نمی‌شود");
    expect(response.text).toContain("تمام پردازش‌های هوش مصنوعی تصویر از اولین پردازش پولی‌اند");
    expect(response.headers["x-powered-by"]).toBeUndefined();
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
