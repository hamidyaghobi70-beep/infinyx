import express, { type Express, type RequestHandler, type Router } from "express";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { rateLimit, type Store } from "express-rate-limit";
import { errorHandler } from "../shared/http/error-handler.js";
import { RINOVYX_IOS_TOUCH_ICON_BASE64 } from "../assets/rinovyx-ios-touch-icon.js";

export interface ApiAppOptions {
  /** Optional security middleware. Mounted before body parsing by design. */
  readonly securityBff?: RequestHandler;
  /** Optional shared store; omit only for single-process private development. */
  readonly rateLimitStore?: Store;
  /** Optional protected API mount. Its middleware runs before its router/body parsers. */
  /** Private demo password; production reads RINOVYX_DEMO_ACCESS_PASSWORD. */
  readonly demoAccessPassword?: string;
  /** Separate finance-operator password; never falls back to the store demo password. */
  readonly demoFinancePassword?: string;
  /** HMAC secret for private demo sessions; production reads RINOVYX_DEMO_SESSION_SECRET. */
  readonly demoSessionSecret?: string;
  /** Restrict every route except /health for a dedicated demo-only Render service. */
  readonly demoOnly?: boolean;
  readonly publicRouter?: Router;
  /** Optional scoped API-key gateway. Authentication runs before its bounded JSON parser. */
  readonly agenticPublicApi?: {
    readonly middleware: Router;
    readonly router: Router;
  };
  readonly authenticatedApi?: {
    readonly middleware: RequestHandler;
    readonly router: Router;
  };
}

export function createApiApp(options: ApiAppOptions = {}): Express {
  const application = express();

  application.disable("x-powered-by");
  // Render terminates TLS and forwards one trusted proxy hop. This keeps
  // express-rate-limit client IP detection valid without trusting arbitrary chains.
  application.set("trust proxy", 1);
  application.use((req, res, next) => {
    if (req.secure) res.setHeader("Strict-Transport-Security", "max-age=31536000");
    next();
  });
  // Apply the request budget before parsing bodies so rejected traffic does not
  // consume JSON parsing work first. Keep the parser's explicit size ceiling.
  application.use(rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 100,
    standardHeaders: true,
    legacyHeaders: false,
    ...(options.rateLimitStore ? { store: options.rateLimitStore } : {})
  }));


  const loginRateLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false });

  const expectedPassword = options.demoAccessPassword ?? process.env.RINOVYX_DEMO_ACCESS_PASSWORD;
  const expectedFinancePassword = options.demoFinancePassword ?? process.env.RINOVYX_FINANCE_ACCESS_PASSWORD;
  const sessionSecret = options.demoSessionSecret ?? process.env.RINOVYX_DEMO_SESSION_SECRET;
  const cookieName = "__Host-rinovyx_demo_session";
  const financeCookieName = "__Host-rinovyx_finance_session";
  const sessionLifetimeSeconds = 8 * 60 * 60;
  const loginPage = `<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>ورود امن | RINOVYX</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#080b13;color:#f5f7fb;font-family:Tahoma,Arial,sans-serif;padding:20px}.panel{width:min(100%,420px);padding:30px;border:1px solid #26334b;border-radius:22px;background:#101827;box-shadow:0 24px 80px #0008}h1{font-size:25px;margin:0 0 8px}.sub{color:#a9b4c8;line-height:1.8;margin:0 0 24px}label{display:block;margin:14px 0 7px;color:#cbd5e1}input{width:100%;padding:14px;border-radius:11px;border:1px solid #34445e;background:#080f1d;color:white;font-size:16px}button{width:100%;padding:14px;margin-top:20px;border:0;border-radius:11px;background:#168cff;color:white;font-weight:bold;font-size:16px;cursor:pointer}.mark{color:#ff8124;font-weight:bold;letter-spacing:2px}.hint{font-size:12px;color:#8391a8;margin-top:18px}</style><main class="panel"><div class="mark">RINOVYX</div><h1>ورود به پنل آزمایشی</h1><p class="sub">این محیط خصوصی است. برای ورود، اطلاعات دسترسی را وارد کنید.</p><form method="post" action="/auth/login" autocomplete="on"><label for="username">نام کاربری</label><input id="username" name="username" value="rinovyx-demo" autocomplete="username" required><label for="password">رمز عبور</label><input id="password" name="password" type="password" autocomplete="current-password" required><button type="submit">ورود امن</button></form><p class="hint">نشست ورود پس از ۸ ساعت منقضی می‌شود.</p></main></html>`;
  const financeLoginPage = `<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>ورود مسئول امور مالی | RINOVYX</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#080b13;color:#f5f7fb;font-family:Tahoma,Arial,sans-serif;padding:20px}.panel{width:min(100%,420px);padding:30px;border:1px solid #26334b;border-radius:22px;background:#101827;box-shadow:0 24px 80px #0008}h1{font-size:25px;margin:0 0 8px}.sub{color:#a9b4c8;line-height:1.8;margin:0 0 24px}label{display:block;margin:14px 0 7px;color:#cbd5e1}input{width:100%;padding:14px;border-radius:11px;border:1px solid #34445e;background:#080f1d;color:white;font-size:16px}button{width:100%;padding:14px;margin-top:20px;border:0;border-radius:11px;background:#168cff;color:white;font-weight:bold;font-size:16px;cursor:pointer}.mark{color:#ff8124;font-weight:bold;letter-spacing:2px}.hint{font-size:12px;color:#8391a8;margin-top:18px}</style><main class="panel"><div class="mark">RINOVYX</div><h1>ورود مسئول مستقل امور مالی</h1><p class="sub">این بخش فقط برای مسئول امور مالی است. دسترسی فروشگاه در این صفحه پذیرفته نمی‌شود.</p><form method="post" action="/auth/finance/login" autocomplete="on"><label for="username">شناسه مسئول مالی</label><input id="username" name="username" value="rinovyx-finance" autocomplete="username" required><label for="password">رمز عبور مستقل</label><input id="password" name="password" type="password" autocomplete="current-password" required><button type="submit">ورود به امور مالی</button></form><p class="hint">نشست مستقل پس از ۸ ساعت منقضی می‌شود.</p></main></html>`;
  const setLoginPageSecurityHeaders = (res: express.Response): void => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  };

  const signSession = (expiresAt: number, subject = "rinovyx-demo"): string => {
    const payload = Buffer.from(JSON.stringify({ sub: subject, exp: expiresAt })).toString("base64url");
    const signature = createHmac("sha256", sessionSecret ?? "").update(payload).digest("base64url");
    return `${payload}.${signature}`;
  };
  const hasValidSession = (req: express.Request, expectedSubject = "rinovyx-demo", expectedCookieName = cookieName): boolean => {
    if (!sessionSecret || sessionSecret.length < 32) return false;
    const cookieHeader = req.get("cookie") ?? "";
    const match = cookieHeader.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${expectedCookieName}=`));
    if (!match) return false;
    const token = match.slice(expectedCookieName.length + 1);
    const separator = token.lastIndexOf(".");
    if (separator <= 0) return false;
    const payload = token.slice(0, separator);
    const supplied = Buffer.from(token.slice(separator + 1));
    const expected = Buffer.from(createHmac("sha256", sessionSecret).update(payload).digest("base64url"));
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return false;
    try {
      const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { sub?: string; exp?: number };
      return decoded.sub === expectedSubject && typeof decoded.exp === "number" && decoded.exp > Math.floor(Date.now() / 1000);
    } catch { return false; }
  };
  const demoSession: RequestHandler = (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    if (!expectedPassword || !sessionSecret || sessionSecret.length < 32) {
      res.status(503).send("Private demo access is not configured");
      return;
    }
    if (hasValidSession(req)) { next(); return; }
    res.redirect(302, "/login");
  };
  const financeSession: RequestHandler = (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    if (!expectedFinancePassword || !sessionSecret || sessionSecret.length < 32) {
      res.status(503).send("Independent finance access is not configured");
      return;
    }
    if (hasValidSession(req, "rinovyx-finance", financeCookieName)) { next(); return; }
    if (req.originalUrl.startsWith("/api/platform/finance")) {
      res.status(401).json({ error: "finance_session_required" });
      return;
    }
    res.redirect(302, "/finance/login");
  };
  const demoOnly = options.demoOnly ?? process.env.RINOVYX_DEMO_ONLY === "true";
  if (demoOnly) {
    application.use((req, res, next) => {
      if (req.path === "/health" || req.path === "/login" || req.path === "/auth/login" || req.path === "/auth/logout" || req.path === "/finance/login" || req.path === "/auth/finance/login" || req.path === "/platform/finance" || req.path === "/auth/finance/logout" || req.path === "/api/platform/finance" || req.path.startsWith("/api/platform/finance/")) return next();
      return demoSession(req, res, next);
    });
  } else {
    application.use(["/demo", "/demo.webmanifest", "/demo-icon.svg", "/demo-apple-touch-icon.png", "/demo-sw.js"], demoSession);
  }
  application.get("/login", (_req, res) => {
    setLoginPageSecurityHeaders(res);
    if (!expectedPassword || !sessionSecret || sessionSecret.length < 32) {
      res.status(503).send("Private demo access is not configured");
      return;
    }
    res.type("html").send(loginPage);
  });
  application.get("/finance/login", (_req, res) => {
    setLoginPageSecurityHeaders(res);
    if (!expectedFinancePassword || !sessionSecret || sessionSecret.length < 32) {
      res.status(503).send("Independent finance access is not configured");
      return;
    }
    res.type("html").send(financeLoginPage);
  });
  application.post("/auth/finance/login", loginRateLimit, express.urlencoded({ extended: false, limit: "4kb" }), (req, res) => {
    setLoginPageSecurityHeaders(res);
    const origin = req.get("origin");
    const expectedOrigin = `${req.protocol}://${req.get("host")}`;
    if (!origin || origin !== expectedOrigin) { res.status(403).send("Invalid request origin"); return; }
    if (!expectedFinancePassword || !sessionSecret || sessionSecret.length < 32) {
      res.status(503).send("Independent finance access is not configured");
      return;
    }
    const username = typeof req.body?.username === "string" ? req.body.username : "";
    const suppliedPassword = Buffer.from(typeof req.body?.password === "string" ? req.body.password : "");
    const configuredPassword = Buffer.from(expectedFinancePassword);
    const validPassword = suppliedPassword.length === configuredPassword.length && timingSafeEqual(suppliedPassword, configuredPassword);
    if (username !== "rinovyx-finance" || !validPassword) {
      res.status(401).type("html").send(financeLoginPage.replace("<h1>ورود مسئول مستقل امور مالی</h1>", "<h1>اطلاعات ورود نادرست است</h1>"));
      return;
    }
    const expiresAt = Math.floor(Date.now() / 1000) + sessionLifetimeSeconds;
    res.setHeader("Set-Cookie", `${financeCookieName}=${signSession(expiresAt, "rinovyx-finance")}; Path=/; Max-Age=${sessionLifetimeSeconds}; HttpOnly; Secure; SameSite=Strict`);
    res.redirect(303, "/platform/finance");
  });
  application.post("/auth/finance/logout", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const origin = req.get("origin");
    const expectedOrigin = `${req.protocol}://${req.get("host")}`;
    if (!origin || origin !== expectedOrigin) { res.status(403).end(); return; }
    if (!hasValidSession(req, "rinovyx-finance", financeCookieName)) { res.status(401).end(); return; }
    res.setHeader("Set-Cookie", `${financeCookieName}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`);
    res.redirect(303, "/finance/login");
  });
  application.post("/auth/login", loginRateLimit, express.urlencoded({ extended: false, limit: "4kb" }), (req, res) => {
    setLoginPageSecurityHeaders(res);
    const origin = req.get("origin");
    const expectedOrigin = `${req.protocol}://${req.get("host")}`;
    if (!origin || origin !== expectedOrigin) { res.status(403).send("Invalid request origin"); return; }
    if (!expectedPassword || !sessionSecret || sessionSecret.length < 32) {
      res.status(503).send("Private demo access is not configured");
      return;
    }
    const username = typeof req.body?.username === "string" ? req.body.username : "";
    const suppliedPassword = Buffer.from(typeof req.body?.password === "string" ? req.body.password : "");
    const configuredPassword = Buffer.from(expectedPassword);
    const validPassword = suppliedPassword.length === configuredPassword.length && timingSafeEqual(suppliedPassword, configuredPassword);
    if (username !== "rinovyx-demo" || !validPassword) {
      res.status(401).type("html").send(loginPage.replace("<h1>ورود به پنل آزمایشی</h1>", "<h1>اطلاعات ورود نادرست است</h1>"));
      return;
    }
    const expiresAt = Math.floor(Date.now() / 1000) + sessionLifetimeSeconds;
    res.setHeader("Set-Cookie", `${cookieName}=${signSession(expiresAt)}; Path=/; Max-Age=${sessionLifetimeSeconds}; HttpOnly; Secure; SameSite=Strict`);
    res.redirect(303, "/demo");
  });
  // The private-demo logout handler must not shadow the OIDC BFF logout route.
  if (!options.securityBff) {
    application.post("/auth/logout", (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      if (!hasValidSession(req)) { res.status(401).end(); return; }
      res.setHeader("Set-Cookie", `${cookieName}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`);
      res.redirect(303, "/login");
    });
  }

  // Finance APIs require the separate finance-operator session as well as
  // the authenticated OIDC/API session and platform permissions below.
  if (options.authenticatedApi) application.use("/api/platform/finance", financeSession);

  // The BFF owns its raw request boundary and must reject unexpected bodies
  // before the general-purpose JSON parser can consume them.
  if (options.securityBff) application.use(options.securityBff);
  // External agentic API keys are verified before parsing their bounded body.
  // This gateway is optional and remains disabled unless explicitly composed.
  if (options.agenticPublicApi) {
    application.use("/v1", options.agenticPublicApi.middleware);
    application.use("/v1", express.json({ limit: "32kb", strict: true }), options.agenticPublicApi.router);
  }

  // Public storefront endpoints are intentionally unauthenticated. Mount them
  // after the security BFF's raw boundary, but before the authenticated /api
  // session gate. Parse only their JSON bodies here; protected API bodies remain
  // untouched until session authentication and CSRF validation have succeeded.
  if (options.publicRouter) {
    application.use(express.json({ limit: "100kb" }), options.publicRouter);
  }

  // Authenticate and enforce CSRF before the protected API parser consumes bodies.
  if (options.authenticatedApi) {
    application.use(
      "/api",
      options.authenticatedApi.middleware,
      express.json({ limit: "100kb" }),
      options.authenticatedApi.router
    );
  }
  application.use(express.json({ limit: "100kb" }));

  // The root is the simple eight-room hub. The public marketplace has its own route.
  const setPublicPageHeaders = (res: express.Response): void => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Content-Security-Policy", "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");
  };
  const inlineScriptHashCache = new Map<string, string[]>();
  const getInlineScriptHashes = (fileName: string): string[] => {
    const cached = inlineScriptHashCache.get(fileName);
    if (cached) return cached;
    const html = readFileSync(resolve(process.cwd(), "public", fileName), "utf8");
    const hashes = [...html.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi)]
      .map((match) => match[1] ?? "")
      .filter((script) => script.trim().length > 0)
      .map((script) => `'sha256-${createHash("sha256").update(script).digest("base64")}'`);
    inlineScriptHashCache.set(fileName, hashes);
    return hashes;
  };
  const setDocumentSecurityHeaders = (res: express.Response, fileName: string): void => {
    const hashes = getInlineScriptHashes(fileName);
    const scriptSource = hashes.length > 0 ? `'self' ${hashes.join(" ")}` : "'self'";
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Content-Security-Policy", `default-src 'self'; script-src ${scriptSource}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data: https:; connect-src 'self'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'; object-src 'none'; worker-src 'self' blob:; manifest-src 'self'`);
  };

  const sendHome = (_req: express.Request, res: express.Response) => {
    setPublicPageHeaders(res);
    res.sendFile("public/index.html", { root: process.cwd() });
  };
  const sendMarketplace = (_req: express.Request, res: express.Response) => {
    setPublicPageHeaders(res);
    res.sendFile("public/marketplace.html", { root: process.cwd() });
  };
  const sendSellerPanel = (_req: express.Request, res: express.Response) => {
    setDocumentSecurityHeaders(res, "seller-panel.html");
    res.sendFile("public/seller-panel.html", { root: process.cwd() });
  };
  application.get("/", sendHome);
  application.get("/marketplace", sendMarketplace);
  application.get("/marketplace.html", sendMarketplace);
  application.get("/marketplace.js", (_req, res) => {
    res.type("application/javascript");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'");
    res.sendFile("public/marketplace.js", { root: process.cwd() });
  });

  application.get("/assets/rinovyx-official-logo.webp", (_req, res) => {
    res.type("image/webp");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.sendFile("public/assets/rinovyx-official-logo.webp", { root: process.cwd() });
  });

  application.get(["/seller", "/seller-panel", "/seller-panel.html"], sendSellerPanel);

  application.get("/rinovyx-electric-light.css", (_req, res) => {
    res.type("text/css");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.sendFile("public/rinovyx-electric-light.css", { root: process.cwd() });
  });

  application.get("/rinovyx-neon-identity.css", (_req, res) => {
    res.type("text/css");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.sendFile("public/rinovyx-neon-identity.css", { root: process.cwd() });
  });

  application.get("/rinovyx-seller-panel.css", (_req, res) => {
    res.type("text/css");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.sendFile("public/rinovyx-seller-panel.css", { root: process.cwd() });
  });

  application.get("/rinovyx-seller-navigation.js", (_req, res) => {
    res.type("application/javascript");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.sendFile("public/rinovyx-seller-navigation.js", { root: process.cwd() });
  });

  application.get("/seller/invite", (_req, res) => {
    setDocumentSecurityHeaders(res, "seller-invite.html");
    res.sendFile("public/seller-invite.html", { root: process.cwd() });
  });

  application.get("/seller/growth", sendSellerPanel);

  application.get(["/order-support", "/order-support.html"], (_req, res) => {
    setDocumentSecurityHeaders(res, "order-support.html");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.sendFile("public/order-support.html", { root: process.cwd() });
  });

  application.get(["/buyer/wallet", "/buyer-wallet.html"], (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'");
    res.sendFile("public/buyer-wallet.html", { root: process.cwd() });
  });

  application.get("/buyer/saved-items", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'");
    res.sendFile("public/buyer-saved-items.html", { root: process.cwd() });
  });

  application.get("/buyer-saved-items.js", (_req, res) => {
    res.type("application/javascript");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'");
    res.sendFile("public/buyer-saved-items.js", { root: process.cwd() });
  });

  application.get("/buyer-wallet.js", (_req, res) => {
    res.type("application/javascript");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'");
    res.sendFile("public/buyer-wallet.js", { root: process.cwd() });
  });

  application.get("/demo", (_req, res) => {
    setDocumentSecurityHeaders(res, "demo.html");
    res.sendFile("public/demo.html", { root: process.cwd() });
  });

  application.get("/demo.webmanifest", (_req, res) => {
    res.type("application/manifest+json");
    res.setHeader("Cache-Control", "no-store");
    res.sendFile("public/demo.webmanifest", { root: process.cwd() });
  });

  application.get("/demo-icon.svg", (_req, res) => {
    res.type("image/svg+xml");
    res.setHeader("Cache-Control", "no-store");
    res.sendFile("public/demo-icon.svg", { root: process.cwd() });
  });

  application.get("/demo-apple-touch-icon.png", (_req, res) => {
    res.type("image/png");
    res.setHeader("Cache-Control", "no-store");
    res.send(Buffer.from(RINOVYX_IOS_TOUCH_ICON_BASE64, "base64"));
  });

  application.get("/demo-sw.js", (_req, res) => {
    res.type("application/javascript");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Service-Worker-Allowed", "/demo");
    res.sendFile("public/demo-sw.js", { root: process.cwd() });
  });

  application.get("/platform/customer-cases", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'");
    res.sendFile("public/platform-cases.html", { root: process.cwd() });
  });

  application.get("/platform-cases.js", (_req, res) => {
    res.type("application/javascript");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'");
    res.sendFile("public/platform-cases.js", { root: process.cwd() });
  });

  application.get("/platform/finance", financeSession, (_req, res) => {
    setDocumentSecurityHeaders(res, "platform-finance.html");
    res.sendFile("public/platform-finance.html", { root: process.cwd() });
  });

  application.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });

  // The companion experience is deferred from V1; do not expose its client bundle
  // through the generic static-asset allowlist.
  application.get("/companion.js", (_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  // Serve public asset file types only. HTML documents remain behind explicit
  // routes so protected demo files cannot be fetched directly as /demo.html.
  const publicAssets = express.static(resolve(process.cwd(), "public"), {
    index: false,
    dotfiles: "deny",
    fallthrough: true,
    setHeaders: (res) => {
      res.setHeader("Cache-Control", "public, max-age=300");
      res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    }
  });
  application.use((req, res, next) => {
    if (!/\.(?:css|js|svg|webp|png|jpe?g|gif|ico|woff2?|ttf|otf)$/i.test(req.path)) return next();
    return publicAssets(req, res, next);
  });

  application.use((_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  application.use(errorHandler);
  return application;
}

export const app = createApiApp();
