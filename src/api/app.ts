import express, { type Express, type RequestHandler, type Router } from "express";
import { timingSafeEqual } from "node:crypto";
import { rateLimit, type Store } from "express-rate-limit";
import { errorHandler } from "../shared/http/error-handler.js";

export interface ApiAppOptions {
  /** Optional security middleware. Mounted before body parsing by design. */
  readonly securityBff?: RequestHandler;
  /** Optional shared store; omit only for single-process private development. */
  readonly rateLimitStore?: Store;
  /** Optional protected API mount. Its middleware runs before its router/body parsers. */
  /** Private demo password; production reads RINOVYX_DEMO_ACCESS_PASSWORD and fails closed if absent. */
  readonly demoAccessPassword?: string;
  /** Restrict every route except /health for a dedicated demo-only Render service. */
  readonly demoOnly?: boolean;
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
  // Apply the request budget before parsing bodies so rejected traffic does not
  // consume JSON parsing work first. Keep the parser's explicit size ceiling.
  application.use(rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 100,
    standardHeaders: true,
    legacyHeaders: false,
    ...(options.rateLimitStore ? { store: options.rateLimitStore } : {})
  }));


  const demoAccess: RequestHandler = (req, res, next) => {
    const expectedPassword = options.demoAccessPassword ?? process.env.RINOVYX_DEMO_ACCESS_PASSWORD;
    res.setHeader("Cache-Control", "no-store");
    if (!expectedPassword) {
      res.status(503).json({ error: "Private demo access is not configured" });
      return;
    }
    const authorization = req.get("authorization") ?? "";
    if (!authorization.startsWith("Basic ")) {
      res.setHeader("WWW-Authenticate", 'Basic realm="RINOVYX Private Demo", charset="UTF-8"');
      res.status(401).end();
      return;
    }
    const decoded = Buffer.from(authorization.slice(6), "base64").toString("utf8");
    const separator = decoded.indexOf(":");
    const username = separator >= 0 ? decoded.slice(0, separator) : "";
    const suppliedPassword = Buffer.from(separator >= 0 ? decoded.slice(separator + 1) : "");
    const configuredPassword = Buffer.from(expectedPassword);
    const validPassword = suppliedPassword.length === configuredPassword.length
      && timingSafeEqual(suppliedPassword, configuredPassword);
    if (username !== "rinovyx-demo" || !validPassword) {
      res.setHeader("WWW-Authenticate", 'Basic realm="RINOVYX Private Demo", charset="UTF-8"');
      res.status(401).end();
      return;
    }
    next();
  };

  const demoOnly = options.demoOnly ?? process.env.RINOVYX_DEMO_ONLY === "true";
  if (demoOnly) {
    application.use((req, res, next) => req.path === "/health" ? next() : demoAccess(req, res, next));
  } else {
    application.use(["/demo", "/demo.webmanifest", "/demo-icon.svg", "/demo-sw.js"], demoAccess);
  }

  // The BFF owns its raw request boundary and must reject unexpected bodies
  // before the general-purpose JSON parser can consume them.
  if (options.securityBff) application.use(options.securityBff);
  // Authenticate and enforce CSRF before the app-owned API parser consumes bodies.
  if (options.authenticatedApi) {
    application.use(
      "/api",
      options.authenticatedApi.middleware,
      express.json({ limit: "100kb" }),
      options.authenticatedApi.router
    );
  }
  application.use(express.json({ limit: "100kb" }));

  application.get("/", (_req, res) => {
    res.sendFile("public/index.html", { root: process.cwd() });
  });

  application.get("/demo", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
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

  application.get("/demo-sw.js", (_req, res) => {
    res.type("application/javascript");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Service-Worker-Allowed", "/demo");
    res.sendFile("public/demo-sw.js", { root: process.cwd() });
  });

  application.get("/platform/finance", (_req, res) => {
    res.sendFile("public/platform-finance.html", { root: process.cwd() });
  });

  application.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });

  application.use((_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  application.use(errorHandler);
  return application;
}

export const app = createApiApp();
