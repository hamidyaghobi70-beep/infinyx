import {
  isCoreEngineState,
  type CurrentUserResponse,
  type DashboardSummaryResponse,
} from "./contracts";

export type ApiFailure =
  | { kind: "unauthorized" }
  | { kind: "forbidden" }
  | { kind: "rate-limited"; retryAfter: string | null }
  | { kind: "server-error"; status: number }
  | { kind: "network-error" }
  | { kind: "invalid-response" }
  | { kind: "configuration-error" };

export type ApiResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: ApiFailure };

export interface ApiClientOptions {
  baseUrl: string;
  accessToken: string;
  timeoutMs?: number;
}

const MAX_RESPONSE_BYTES = 64 * 1024;

const RFC3339_UTC =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidBaseUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const isLoopback =
      url.hostname === "localhost" ||
      url.hostname === "127.0.0.1" ||
      url.hostname === "[::1]";
    const cleanOrigin =
      url.pathname === "/" &&
      url.search.length === 0 &&
      url.hash.length === 0 &&
      url.username.length === 0 &&
      url.password.length === 0;
    return (
      cleanOrigin &&
      (url.protocol === "https:" || (url.protocol === "http:" && isLoopback))
    );
  } catch {
    return false;
  }
}

function parseDashboard(value: unknown): DashboardSummaryResponse | null {
  if (!isRecord(value) || !isRecord(value.data) || !isRecord(value.data.core_engine)) {
    return null;
  }

  const core = value.data.core_engine;
  if (
    !isCoreEngineState(core.state) ||
    typeof core.observed_at !== "string" ||
    !RFC3339_UTC.test(core.observed_at) ||
    Number.isNaN(Date.parse(core.observed_at)) ||
    typeof value.request_id !== "string" ||
    value.request_id.length === 0
  ) {
    return null;
  }

  return {
    data: {
      core_engine: {
        state: core.state,
        observed_at: core.observed_at,
      },
    },
    request_id: value.request_id,
  };
}

function parseCurrentUser(value: unknown): CurrentUserResponse | null {
  if (!isRecord(value) || !isRecord(value.data)) return null;
  const { subject, display_name } = value.data;

  if (
    typeof subject !== "string" ||
    subject.length === 0 ||
    !(typeof display_name === "string" || display_name === null) ||
    typeof value.request_id !== "string" ||
    value.request_id.length === 0
  ) {
    return null;
  }

  return {
    data: { subject, display_name },
    request_id: value.request_id,
  };
}

async function readBoundedResponseText(response: Response): Promise<string | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;

  const decoder = new TextDecoder("utf-8", { fatal: true });
  let totalBytes = 0;
  let text = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } catch {
    await reader.cancel().catch(() => undefined);
    return null;
  } finally {
    reader.releaseLock();
  }
}

async function get<T>(
  options: ApiClientOptions,
  path: string,
  parse: (value: unknown) => T | null,
): Promise<ApiResult<T>> {
  const { baseUrl, accessToken } = options;
  const timeoutMs = options.timeoutMs ?? 10_000;

  if (
    !isValidBaseUrl(baseUrl) ||
    typeof accessToken !== "string" ||
    accessToken.length === 0 ||
    accessToken !== accessToken.trim() ||
    !Number.isFinite(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 60_000
  ) {
    return { ok: false, error: { kind: "configuration-error" } };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${baseUrl.replace(/\/+$/, "")}${path}`, {
      method: "GET",
      redirect: "error",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      signal: controller.signal,
    });

    if (response.status === 401) {
      await response.body?.cancel().catch(() => undefined);
      return { ok: false, error: { kind: "unauthorized" } };
    }
    if (response.status === 403) {
      await response.body?.cancel().catch(() => undefined);
      return { ok: false, error: { kind: "forbidden" } };
    }
    if (response.status === 429) {
      await response.body?.cancel().catch(() => undefined);
      return {
        ok: false,
        error: {
          kind: "rate-limited",
          retryAfter: response.headers.get("Retry-After"),
        },
      };
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return { ok: false, error: { kind: "server-error", status: response.status } };
    }

    const contentType = response.headers.get("Content-Type") ?? "";
    const contentLength = response.headers.get("Content-Length");
    if (
      !/^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|\s*$)/i.test(contentType) ||
      (contentLength !== null &&
        (!/^\d+$/.test(contentLength) || Number(contentLength) > MAX_RESPONSE_BYTES))
    ) {
      await response.body?.cancel().catch(() => undefined);
      return { ok: false, error: { kind: "invalid-response" } };
    }

    const text = await readBoundedResponseText(response);
    if (text === null) {
      return controller.signal.aborted
        ? { ok: false, error: { kind: "network-error" } }
        : { ok: false, error: { kind: "invalid-response" } };
    }

    let body: unknown;
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      return { ok: false, error: { kind: "invalid-response" } };
    }

    const parsed = parse(body);
    return parsed
      ? { ok: true, value: parsed }
      : { ok: false, error: { kind: "invalid-response" } };
  } catch {
    return { ok: false, error: { kind: "network-error" } };
  } finally {
    clearTimeout(timeout);
  }
}

export function getDashboardSummary(
  options: ApiClientOptions,
): Promise<ApiResult<DashboardSummaryResponse>> {
  return get(options, "/api/v1/dashboard/summary", parseDashboard);
}

export function getCurrentUser(
  options: ApiClientOptions,
): Promise<ApiResult<CurrentUserResponse>> {
  return get(options, "/api/v1/me", parseCurrentUser);
}
