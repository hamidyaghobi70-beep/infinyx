import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getCurrentUser,
  getDashboardSummary,
  type ApiClientOptions,
} from "../apps/mobile/src/api/api-client";

const options: ApiClientOptions = {
  baseUrl: "https://api.example.test",
  accessToken: "test-access-token",
};

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("mobile read-only API client", () => {
  it("parses a valid dashboard summary", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({
      data: { core_engine: { state: "unknown", observed_at: "2026-12-02T00:00:00Z" } },
      request_id: "req-123",
    })));

    await expect(getDashboardSummary(options)).resolves.toEqual({
      ok: true,
      value: {
        data: { core_engine: { state: "unknown", observed_at: "2026-12-02T00:00:00Z" } },
        request_id: "req-123",
      },
    });
  });

  it("parses the minimal current-user response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({
      data: { subject: "opaque-subject", display_name: null },
      request_id: "req-456",
    })));

    await expect(getCurrentUser(options)).resolves.toMatchObject({
      ok: true,
      value: { data: { subject: "opaque-subject", display_name: null } },
    });
  });

  it("rejects URL user-info before making a request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(getDashboardSummary({
      ...options,
      baseUrl: "https://user:password@api.example.test",
    })).resolves.toEqual({
      ok: false,
      error: { kind: "configuration-error" },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects non-JSON and oversized successful responses", async () => {
    let oversizedStreamCancelled = false;
    const oversizedBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("x".repeat(65 * 1024)));
      },
      cancel() {
        oversizedStreamCancelled = true;
      },
    });
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(new Response("not json", {
        status: 200,
        headers: { "Content-Type": "text/plain" },
      }))
      .mockResolvedValueOnce(new Response(oversizedBody, {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })));

    await expect(getDashboardSummary(options)).resolves.toEqual({
      ok: false,
      error: { kind: "invalid-response" },
    });
    await expect(getDashboardSummary(options)).resolves.toEqual({
      ok: false,
      error: { kind: "invalid-response" },
    });
    expect(oversizedStreamCancelled).toBe(true);
  });

  it("maps authentication, authorization, and rate-limit responses", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(new Response(null, {
        status: 429,
        headers: { "Retry-After": "30" },
      })));

    await expect(getDashboardSummary(options)).resolves.toEqual({
      ok: false, error: { kind: "unauthorized" },
    });
    await expect(getDashboardSummary(options)).resolves.toEqual({
      ok: false, error: { kind: "forbidden" },
    });
    await expect(getDashboardSummary(options)).resolves.toEqual({
      ok: false, error: { kind: "rate-limited", retryAfter: "30" },
    });
  });

  it("cancels response bodies for non-success HTTP statuses", async () => {
    const cancelled: number[] = [];
    const responseWithBody = (status: number, index: number, headers: Record<string, string> = {}) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("ignored error body"));
        },
        cancel() {
          cancelled.push(index);
        },
      });
      return new Response(body, { status, headers });
    };
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(responseWithBody(401, 401))
      .mockResolvedValueOnce(responseWithBody(403, 403))
      .mockResolvedValueOnce(responseWithBody(429, 429, { "Retry-After": "30" }))
      .mockResolvedValueOnce(responseWithBody(503, 503)));

    await expect(getDashboardSummary(options)).resolves.toEqual({
      ok: false, error: { kind: "unauthorized" },
    });
    await expect(getDashboardSummary(options)).resolves.toEqual({
      ok: false, error: { kind: "forbidden" },
    });
    await expect(getDashboardSummary(options)).resolves.toEqual({
      ok: false, error: { kind: "rate-limited", retryAfter: "30" },
    });
    await expect(getDashboardSummary(options)).resolves.toEqual({
      ok: false, error: { kind: "server-error", status: 503 },
    });
    expect(cancelled.sort((a, b) => a - b)).toEqual([401, 403, 429, 503]);
  });

  it("rejects unknown states and malformed timestamps", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        data: { core_engine: { state: "starting", observed_at: "2026-12-02T00:00:00Z" } },
        request_id: "req-1",
      }))
      .mockResolvedValueOnce(jsonResponse({
        data: { core_engine: { state: "ready", observed_at: "not-a-timestamp" } },
        request_id: "req-2",
      })));

    await expect(getDashboardSummary(options)).resolves.toEqual({
      ok: false, error: { kind: "invalid-response" },
    });
    await expect(getDashboardSummary(options)).resolves.toEqual({
      ok: false, error: { kind: "invalid-response" },
    });
  });

  it("maps request timeouts without leaking abort details", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      }),
    ));

    const request = getDashboardSummary({ ...options, timeoutMs: 10 });
    await vi.advanceTimersByTimeAsync(10);

    await expect(request).resolves.toEqual({
      ok: false,
      error: { kind: "network-error" },
    });
  });

  it("accepts a valid response at the exact 64 KiB boundary", async () => {
    const payload: Record<string, unknown> = {
      data: {
        core_engine: {
          state: "unknown",
          observed_at: "2026-12-02T00:00:00Z",
        },
      },
      request_id: "req-boundary",
      padding: "",
    };
    const emptyPaddingBody = JSON.stringify(payload);
    payload.padding = "x".repeat(64 * 1024 - emptyPaddingBody.length);
    const body = JSON.stringify(payload);
    expect(new TextEncoder().encode(body).byteLength).toBe(64 * 1024);

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body, {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })));

    await expect(getDashboardSummary(options)).resolves.toEqual({
      ok: true,
      value: {
        data: {
          core_engine: {
            state: "unknown",
            observed_at: "2026-12-02T00:00:00Z",
          },
        },
        request_id: "req-boundary",
      },
    });
  });

  it("rejects malformed UTF-8 response bodies", async () => {
    const malformedBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([0xc3, 0x28]));
        controller.close();
      },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(malformedBody, {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })));

    await expect(getDashboardSummary(options)).resolves.toEqual({
      ok: false,
      error: { kind: "invalid-response" },
    });
  });

  it("maps a timeout while reading the response stream to a network error", async () => {
    vi.useFakeTimers();
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
    const stalledBody = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller;
      },
    });
    vi.stubGlobal("fetch", vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      init?.signal?.addEventListener("abort", () => {
        streamController?.error(new Error("aborted"));
      }, { once: true });
      return Promise.resolve(new Response(stalledBody, {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }));
    }));

    const request = getDashboardSummary({ ...options, timeoutMs: 10 });
    await vi.advanceTimersByTimeAsync(10);

    await expect(request).resolves.toEqual({
      ok: false,
      error: { kind: "network-error" },
    });
  });

  it("maps network failures without leaking fetch errors", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("private network detail")));

    await expect(getDashboardSummary(options)).resolves.toEqual({
      ok: false,
      error: { kind: "network-error" },
    });
  });
});
