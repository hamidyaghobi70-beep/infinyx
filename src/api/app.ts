import express, { type Express, type RequestHandler, type Router } from "express";
import { rateLimit } from "express-rate-limit";
import { errorHandler } from "../shared/http/error-handler.js";

export interface ApiAppOptions {
  /** Optional security middleware. Mounted before body parsing by design. */
  readonly securityBff?: RequestHandler;
  /** Optional protected API mount. Its middleware runs before its router/body parsers. */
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
    legacyHeaders: false
  }));

  // The BFF owns its raw request boundary and must reject unexpected bodies
  // before the general-purpose JSON parser can consume them.
  if (options.securityBff) application.use(options.securityBff);
  // The protected API middleware must authenticate and enforce CSRF before
  // the route-owned parser consumes any request body.
  if (options.authenticatedApi) {
    application.use("/api", options.authenticatedApi.middleware, express.json({ limit: "100kb" }), options.authenticatedApi.router);
  }
  application.use(express.json({ limit: "100kb" }));

  application.get("/", (_req, res) => {
    res.sendFile("public/index.html", { root: process.cwd() });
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
