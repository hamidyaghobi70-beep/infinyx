import express, { type Express, type RequestHandler, type Router } from "express";
import { rateLimit, type Store } from "express-rate-limit";
import { errorHandler } from "../shared/http/error-handler.js";

export interface ApiAppOptions {
  /** Optional security middleware. Mounted before body parsing by design. */
  readonly securityBff?: RequestHandler;
  /** Optional shared store; omit only for single-process private development. */
  readonly rateLimitStore?: Store;
  /** Public buyer capability API; still protected by the global rate limit and its own token boundary. */
  readonly publicApi?: Router;
  /** Protected API mount. Authentication and CSRF checks run before its body parser. */
  readonly authenticatedApi?: {
    readonly middleware: RequestHandler;
    readonly router: Router;
  };
}

export function createApiApp(options: ApiAppOptions = {}): Express {
  const application = express();

  application.disable("x-powered-by");
  // Apply the request budget before parsing bodies so rejected traffic does not
  // consume JSON parsing work first. Keep the parser's explicit size ceiling.
  application.use(rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 100,
    standardHeaders: true,
    legacyHeaders: false,
    ...(options.rateLimitStore ? { store: options.rateLimitStore } : {})
  }));

  // The BFF owns its raw request boundary and must reject unexpected bodies
  // before the general-purpose JSON parser can consume them.
  if (options.securityBff) application.use(options.securityBff);

  // Buyer capabilities are deliberately separate from cookie-authenticated
  // seller/platform APIs. Their router accepts only a scoped bearer capability.
  if (options.publicApi) {
    application.use(
      "/api/rinovyx/buyer",
      express.json({ limit: "16kb" }),
      options.publicApi
    );
  }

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

  application.get("/help", (_req, res) => {
    res.sendFile("public/help.html", { root: process.cwd() });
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
