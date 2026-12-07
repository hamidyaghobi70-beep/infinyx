import { describe, expect, it, vi } from "vitest";
import {
  InstagramDiscoveryProviderError,
  MetaInstagramHashtagDiscoveryPort
} from "../../src/acquisition/meta-instagram-discovery.js";
import type { DiscoveryRequest } from "../../src/acquisition/contracts.js";

function makeRequest(signal = new AbortController().signal): DiscoveryRequest {
  return {
    profile: {
      tenantId: "tenant-a",
      locale: "fa",
      products: [{ productId: "p1", name: "کفش", keywords: ["کتانی"] }]
    },
    limit: 10,
    signal,
    deadlineAt: Date.now() + 10_000
  };
}

describe("official Meta Instagram hashtag discovery adapter", () => {
  it("searches official hashtag endpoints and maps public media authors", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: "12345" }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: [{
          id: "media-1",
          username: "public.shop",
          caption: "قیمت کفش چنده؟ برای خرید راهنمایی می‌خواهم.",
          timestamp: new Date().toISOString(),
          permalink: "https://www.instagram.com/p/example/"
        }]
      }), { status: 200 }));
    const adapter = new MetaInstagramHashtagDiscoveryPort({
      instagramProfessionalAccountId: "123456789",
      accessToken: "secret-token",
      graphApiVersion: "v27.0",
      fetchImpl
    });

    const result = await adapter.discover(makeRequest());
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      sourceId: "public.shop",
      profileUrl: "https://www.instagram.com/public.shop/",
      signals: expect.arrayContaining([
        { kind: "buying_intent", strength: 2 },
        { kind: "product_question", strength: 1 }
      ])
    });
    expect(new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).get("authorization"))
      .toBe("Bearer secret-token");
    expect(String(fetchImpl.mock.calls[0]?.[0])).not.toContain("secret-token");
  });

  it("fails closed on provider errors and rejects malformed configuration", async () => {
    expect(() => new MetaInstagramHashtagDiscoveryPort({
      instagramProfessionalAccountId: "bad",
      accessToken: "secret",
      graphApiVersion: "v27.0"
    })).toThrow(TypeError);

    const adapter = new MetaInstagramHashtagDiscoveryPort({
      instagramProfessionalAccountId: "123456789",
      accessToken: "secret",
      graphApiVersion: "v27.0",
      fetchImpl: async () => new Response("denied", { status: 403 })
    });
    await expect(adapter.discover(makeRequest())).rejects.toBeInstanceOf(InstagramDiscoveryProviderError);
  });

  it("does not make provider calls after cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = vi.fn();
    const adapter = new MetaInstagramHashtagDiscoveryPort({
      instagramProfessionalAccountId: "123456789",
      accessToken: "secret",
      graphApiVersion: "v27.0",
      fetchImpl
    });
    await expect(adapter.discover(makeRequest(controller.signal))).resolves.toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
