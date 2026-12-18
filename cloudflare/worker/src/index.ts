export interface Env {
  INFINYX_GATEWAY_TOKEN: string;
  QWEN_UPSTREAM_URL: string;
  QWEN_UPSTREAM_TOKEN: string;
  QWEN_MODEL_ID: string;
}

interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function tokenMatches(candidate: string, expected: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(candidate)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i]! ^ right[i]!;
  return difference === 0;
}

function validMessages(value: unknown): value is ChatMessage[] {
  return Array.isArray(value) && value.length >= 1 && value.length <= 20 &&
    value.every((item) => typeof item === "object" && item !== null &&
      ["system", "user", "assistant"].includes((item as Record<string, unknown>).role as string) &&
      typeof (item as Record<string, unknown>).content === "string" &&
      ((item as Record<string, unknown>).content as string).trim().length > 0 &&
      ((item as Record<string, unknown>).content as string).length <= 4_000);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return json({ status: "ok", service: "infinyx-qwen-gateway" });
    }
    if (url.pathname !== "/v1/chat/completions") return json({ error: "not_found" }, 404);
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    if (!env.INFINYX_GATEWAY_TOKEN || !env.QWEN_UPSTREAM_URL || !env.QWEN_UPSTREAM_TOKEN || !env.QWEN_MODEL_ID) {
      return json({ error: "gateway_not_configured" }, 503);
    }

    const authorization = request.headers.get("authorization") ?? "";
    if (!authorization.startsWith("Bearer ") ||
        !(await tokenMatches(authorization.slice(7), env.INFINYX_GATEWAY_TOKEN))) {
      return json({ error: "unauthorized" }, 401);
    }

    const contentLength = Number(request.headers.get("content-length") ?? "0");
    if (contentLength > 65_536) return json({ error: "request_too_large" }, 413);
    if (!request.body) return json({ error: "empty_request" }, 400);
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        totalBytes += part.value.byteLength;
        if (totalBytes > 65_536) {
          await reader.cancel();
          return json({ error: "request_too_large" }, 413);
        }
        chunks.push(part.value);
      }
    } catch {
      return json({ error: "invalid_request_body" }, 400);
    }
    const combined = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) { combined.set(chunk, offset); offset += chunk.byteLength; }
    const raw = new TextDecoder().decode(combined);

    let body: unknown;
    try { body = JSON.parse(raw); } catch { return json({ error: "invalid_json" }, 400); }
    if (typeof body !== "object" || body === null) return json({ error: "invalid_request" }, 400);
    const input = body as Record<string, unknown>;
    if (input.model !== env.QWEN_MODEL_ID || !validMessages(input.messages)) {
      return json({ error: "invalid_model_or_messages" }, 400);
    }
    const maxTokens = input.max_tokens === undefined ? 256 : input.max_tokens;
    if (!Number.isInteger(maxTokens) || (maxTokens as number) < 1 || (maxTokens as number) > 512) {
      return json({ error: "invalid_max_tokens" }, 400);
    }

    let upstream: URL;
    try {
      upstream = new URL(env.QWEN_UPSTREAM_URL);
      if (upstream.protocol !== "https:" || upstream.username || upstream.password || upstream.hash) throw new Error();
    } catch {
      return json({ error: "upstream_not_configured" }, 503);
    }

    try {
      const response = await fetch(upstream, {
        method: "POST",
        headers: {
          authorization: `Bearer ${env.QWEN_UPSTREAM_TOKEN}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: env.QWEN_MODEL_ID,
          messages: input.messages,
          max_tokens: maxTokens,
        }),
        signal: AbortSignal.timeout(90_000),
      });
      if (!response.ok) return json({ error: "model_upstream_unavailable" }, 502);
      const result: unknown = await response.json();
      if (typeof result !== "object" || result === null || !("choices" in result) ||
          !Array.isArray((result as { choices: unknown }).choices)) {
        return json({ error: "invalid_model_response" }, 502);
      }
      return json(result);
    } catch {
      return json({ error: "model_upstream_unavailable" }, 502);
    }
  },
} satisfies ExportedHandler<Env>;
