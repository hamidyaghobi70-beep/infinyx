import express from "express";
import { rateLimit } from "express-rate-limit";
import { errorHandler } from "../shared/http/error-handler.js";
import { createKeycloakBearerAuth, type AuthenticatedPrincipal, type KeycloakAccessTokenVerifier } from "./keycloak-auth.js";
import type { HostPrincipal } from "./host-identity.js";

export const app = express();

app.disable("x-powered-by");
app.use(express.json({ limit: "100kb" }));
app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 100,
  standardHeaders: true,
  legacyHeaders: false
}));

type HostIdentityResolver = (
  authenticated: AuthenticatedPrincipal,
  signal?: AbortSignal
) => Promise<HostPrincipal | undefined>;

let identityAuth: ReturnType<typeof createKeycloakBearerAuth> | undefined;
let hostIdentityResolver: HostIdentityResolver | undefined;

export function configureApiAuthentication(verifier?: KeycloakAccessTokenVerifier): void {
  identityAuth = verifier ? createKeycloakBearerAuth(verifier) : undefined;
}

export function configureApiHostIdentityResolver(resolver?: HostIdentityResolver): void {
  hostIdentityResolver = resolver;
}

app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok" });
});

// This endpoint reports only the externally authenticated identity. No caller-supplied
// identity is trusted, and it does not imply internal authorization.
app.get("/api/me", (request, response, next) => {
  if (!identityAuth) {
    response.status(503).json({ error: "Authentication is not configured" });
    return;
  }
  identityAuth(request, response, next);
}, (request, response, next) => {
  if (!request.auth) {
    response.status(401).json({ error: "Unauthorized" });
    return;
  }
  if (!request.auth.scopes.includes("profile:read")) {
    response.status(403).json({ error: "Forbidden" });
    return;
  }
  next();
}, (request, response) => {
  if (!request.auth) {
    response.status(401).json({ error: "Unauthorized" });
    return;
  }
  response.status(200).json({
    issuer: request.auth.issuer,
    subject: request.auth.subject,
    scopes: request.auth.scopes
  });
});

// This endpoint proves that the verified external identity has an internal host-owned
// principal mapping. It intentionally never returns the internal principal identifier.
app.get("/api/identity", (request, response, next) => {
  if (!identityAuth) {
    response.status(503).json({ error: "Authentication is not configured" });
    return;
  }
  identityAuth(request, response, next);
}, (request, response, next) => {
  if (!request.auth) {
    response.status(401).json({ error: "Unauthorized" });
    return;
  }
  if (!request.auth.scopes.includes("identity:read")) {
    response.status(403).json({ error: "Forbidden" });
    return;
  }
  next();
}, (request, response, next) => {
  if (!hostIdentityResolver) {
    response.status(503).json({ error: "Host identity resolution is not configured" });
    return;
  }
  next();
}, async (request, response) => {
  if (!request.auth) {
    response.status(401).json({ error: "Unauthorized" });
    return;
  }
  if (!hostIdentityResolver) {
    response.status(503).json({ error: "Host identity resolution is not configured" });
    return;
  }

  const controller = new AbortController();
  const abortOnRequestAborted = () => controller.abort(new Error("Request aborted"));
  const abortOnResponseClose = () => {
    if (!response.writableEnded) controller.abort(new Error("Client disconnected"));
  };
  const cleanup = () => {
    request.off("aborted", abortOnRequestAborted);
    response.off("close", abortOnResponseClose);
    response.off("finish", cleanup);
  };
  request.once("aborted", abortOnRequestAborted);
  response.once("close", abortOnResponseClose);
  response.once("finish", cleanup);

  try {
    const principal = await hostIdentityResolver(request.auth, controller.signal);
    if (controller.signal.aborted) return;
    if (!principal ||
        typeof principal.principalId !== "string" ||
        !principal.principalId.trim() ||
        principal.principalId !== principal.principalId.trim() ||
        principal.principalId.length > 256 ||
        /[\u0000-\u001f\u007f]/.test(principal.principalId) ||
        principal.issuer !== request.auth.issuer ||
        principal.subject !== request.auth.subject) {
      response.status(403).json({ error: "Forbidden" });
      return;
    }
    response.status(200).json({
      authenticated: true,
      scopes: request.auth.scopes
    });
  } catch {
    // A disconnected caller is not an authorization denial or service outage.
    if (controller.signal.aborted) return;
    // Resolver operational failure is not an identity denial; never fall back to the external subject.
    response.status(503).json({ error: "Host identity resolution is unavailable" });
  } finally {
    cleanup();
  }
});

app.use((_req, res) => {
  res.status(404).json({ error: "Not found" });
});

app.use(errorHandler);
