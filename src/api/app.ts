import express from "express";
import { rateLimit } from "express-rate-limit";
import { errorHandler } from "../shared/http/error-handler.js";
import { createKeycloakBearerAuth, type KeycloakAccessTokenVerifier } from "./keycloak-auth.js";

export const app = express();

app.disable("x-powered-by");
app.use(express.json({ limit: "100kb" }));
app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 100,
  standardHeaders: true,
  legacyHeaders: false
}));

let identityAuth: ReturnType<typeof createKeycloakBearerAuth> | undefined;

export function configureApiAuthentication(verifier?: KeycloakAccessTokenVerifier): void {
  identityAuth = verifier ? createKeycloakBearerAuth(verifier) : undefined;
}

app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok" });
});

// This endpoint is deliberately unavailable until a complete OIDC issuer/audience
// pair is configured. No caller-supplied identity is trusted.
app.get("/api/me", (request, response, next) => {
  if (!identityAuth) {
    response.status(503).json({ error: "Authentication is not configured" });
    return;
  }
  identityAuth(request, response, next);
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

app.use((_req, res) => {
  res.status(404).json({ error: "Not found" });
});

app.use(errorHandler);
