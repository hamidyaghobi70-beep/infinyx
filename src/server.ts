import express, { type Express, type Request, type Response } from "express";
import type { AuthenticatedPrincipal } from "./core/authenticated-principal.js";
import rateLimit from "express-rate-limit";
import {
  createBearerAuthMiddleware,
  createJwtPrincipalVerifier,
  getAuthenticatedPrincipal,
} from "./core/authenticated-principal.js";
import {
  NeonAiGatewayClient,
  type NeonChatCompletion,
  type NeonChatMessage,
} from "./providers/neon-ai-gateway.js";
import { QwenColabClient } from "./providers/qwen-colab.js";

interface ChatProviderClient {
  chatCompletions(
    messages: readonly NeonChatMessage[],
    options?: { readonly maxTokens?: number; readonly temperature?: number },
  ): Promise<NeonChatCompletion>;
}

interface AppDependencies {
  readonly client?: ChatProviderClient;
  readonly assertProviderReady?: () => Promise<void>;
  readonly verifyToken?: (token: string) => AuthenticatedPrincipal;
}

function isChatMessage(value: unknown): value is NeonChatMessage {
  if (typeof value !== "object" || value === null) return false;
  const message = value as Record<string, unknown>;
  return (
    (message.role === "system" || message.role === "user" || message.role === "assistant") &&
    typeof message.content === "string" &&
    message.content.trim().length > 0 &&
    message.content.length <= 8_000
  );
}

function upstreamStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("status" in error)) return undefined;
  return typeof error.status === "number" ? error.status : undefined;
}

export function createApp(dependencies: AppDependencies = {}): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "64kb", strict: true }));

  app.get("/health", (_request: Request, response: Response) => {
    response.status(200).json({ status: "ok" });
  });

  const chatRateLimit = rateLimit({
    windowMs: 60_000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
  });

  const requireAuthentication = dependencies.verifyToken
    ? createBearerAuthMiddleware(dependencies.verifyToken)
    : (_request: Request, response: Response) => {
        response.status(503).json({ error: "authentication_not_configured" });
      };

  app.post("/api/chat", chatRateLimit, requireAuthentication, async (request, response) => {
    if (!getAuthenticatedPrincipal(request)) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    if (!dependencies.client) {
      response.status(503).json({ error: "llm_provider_not_configured" });
      return;
    }

    const body: unknown = request.body;
    if (
      typeof body !== "object" ||
      body === null ||
      !("messages" in body) ||
      !Array.isArray(body.messages) ||
      body.messages.length < 1 ||
      body.messages.length > 30 ||
      !body.messages.every(isChatMessage)
    ) {
      response.status(400).json({ error: "invalid_messages" });
      return;
    }

    try {
      const completion = await dependencies.client.chatCompletions(body.messages, {
        maxTokens: 512,
      });
      const content: unknown = completion.choices[0]?.message.content;
      if (typeof content !== "string") {
        response.status(502).json({ error: "invalid_provider_response" });
        return;
      }
      response.status(200).json({
        model: completion.model ?? "configured",
        message: content,
      });
    } catch (error) {
      const status = upstreamStatus(error);
      if (status === 429) {
        response.status(429).json({ error: "llm_rate_limited" });
        return;
      }
      if (status === 401 || status === 403) {
        response.status(502).json({ error: "llm_provider_auth_failed" });
        return;
      }
      response.status(502).json({ error: "llm_provider_unavailable" });
    }
  });

  return app;
}

function createRuntimeDependencies(): AppDependencies {
  const {
    INFINYX_LLM_PROVIDER,
    INFINYX_LLM_MODEL,
    INFINYX_LLM_TIMEOUT_MS,
    NEON_AI_GATEWAY_BASE_URL,
    NEON_AI_GATEWAY_TOKEN,
    QWEN_COLAB_BASE_URL,
    QWEN_COLAB_TOKEN,
  } = process.env;
  const { NODE_ENV, INFINYX_AUTH_MODE, INFINYX_AUTH_ISSUER, INFINYX_AUTH_AUDIENCE, INFINYX_AUTH_PUBLIC_KEY_PEM } = process.env;

  let client: ChatProviderClient | undefined;
  let assertProviderReady: (() => Promise<void>) | undefined;

  if (INFINYX_LLM_PROVIDER === "qwen-colab") {
    if (QWEN_COLAB_BASE_URL && QWEN_COLAB_TOKEN && INFINYX_LLM_MODEL) {
      client = new QwenColabClient({
        baseUrl: QWEN_COLAB_BASE_URL,
        token: QWEN_COLAB_TOKEN,
        model: INFINYX_LLM_MODEL,
        timeoutMs: Number(INFINYX_LLM_TIMEOUT_MS ?? 60_000),
      });
    }
  } else if (NEON_AI_GATEWAY_BASE_URL && NEON_AI_GATEWAY_TOKEN && INFINYX_LLM_MODEL) {
    const neonClient = new NeonAiGatewayClient({
      baseUrl: NEON_AI_GATEWAY_BASE_URL,
      token: NEON_AI_GATEWAY_TOKEN,
      model: INFINYX_LLM_MODEL,
      timeoutMs: Number(INFINYX_LLM_TIMEOUT_MS ?? 30_000),
    });
    client = neonClient;
    assertProviderReady = () => neonClient.assertModelEnabled();
  }

  // The standalone JWT verifier is only an isolated development/test adapter.
  // It does not resolve platform users or prove tenant membership, so never enable it in production.
  const verifyToken =
    NODE_ENV !== "production" &&
    INFINYX_AUTH_MODE === "isolated-test-jwt" &&
    INFINYX_AUTH_ISSUER && INFINYX_AUTH_AUDIENCE && INFINYX_AUTH_PUBLIC_KEY_PEM
      ? createJwtPrincipalVerifier({
          issuer: INFINYX_AUTH_ISSUER,
          audience: INFINYX_AUTH_AUDIENCE,
          publicKeyPem: INFINYX_AUTH_PUBLIC_KEY_PEM.replace(/\\n/g, "\n"),
        })
      : undefined;

  return { client, assertProviderReady, verifyToken };
}

async function main(): Promise<void> {
  const dependencies = createRuntimeDependencies();
  await dependencies.assertProviderReady?.();
  const app = createApp(dependencies);
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new TypeError("PORT must be a valid TCP port.");
  }
  app.listen(port, "0.0.0.0", () => {
    process.stdout.write(`INFINYX server listening on port ${port}\n`);
  });
}

if (process.env.NODE_ENV !== "test") {
  void main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "startup failed";
    process.stderr.write(`INFINYX startup failed: ${message}\n`);
    process.exitCode = 1;
  });
}
