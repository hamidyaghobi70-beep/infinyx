import { describe, expect, it, vi } from "vitest";
import {
  ExternalDeliveryOutcomeUnknownError,
  MetaInstagramMessagingPort,
  type MessageDeliveryIdempotencyPort
} from "../../src/agent/meta-instagram-messaging-port.js";

function ledger(state: "reserved" | "already_sent" | "in_flight" | "unknown" = "reserved") {
  return {
    reserve: vi.fn(async () => state),
    markSent: vi.fn(async () => undefined),
    markUnknown: vi.fn(async () => undefined)
  } satisfies MessageDeliveryIdempotencyPort;
}

const input = {
  tenantId: "tenant-a",
  channel: "instagram" as const,
  recipientRef: "123456789",
  text: "سلام، من دستیار هوشمند فروشگاه هستم. قیمت محصول ...",
  idempotencyKey: "inbound-1"
};

describe("Meta Instagram response delivery", () => {
  it("sends a RESPONSE only after reserving a durable idempotency key", async () => {
    const idempotency = ledger();
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.method).toBe("POST");
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer page-token");
      const body = JSON.parse(String(init?.body)) as {
        messaging_type: string;
        recipient: { id: string };
      };
      expect(body.messaging_type).toBe("RESPONSE");
      expect(body.recipient.id).toBe(input.recipientRef);
      return new Response(JSON.stringify({ message_id: "meta-message-1" }), { status: 200 });
    });
    const port = new MetaInstagramMessagingPort({
      pageId: "123456789",
      pageAccessToken: "page-token",
      graphApiVersion: "v27.0",
      idempotency,
      fetchImpl
    });

    await expect(port.send(input)).resolves.toEqual({
      status: "sent",
      providerMessageId: "meta-message-1"
    });
    expect(idempotency.reserve).toHaveBeenCalledOnce();
    expect(idempotency.markSent).toHaveBeenCalledOnce();
    expect(idempotency.markUnknown).not.toHaveBeenCalled();
    expect(String(fetchImpl.mock.calls[0]?.[0])).not.toContain("page-token");
  });

  it("suppresses duplicate and concurrent sends", async () => {
    const idempotency = ledger("already_sent");
    const fetchImpl = vi.fn();
    const port = new MetaInstagramMessagingPort({
      pageId: "123456789",
      pageAccessToken: "page-token",
      graphApiVersion: "v27.0",
      idempotency,
      fetchImpl
    });
    await expect(port.send(input)).resolves.toEqual({ status: "duplicate" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("marks ambiguous external outcomes unknown and blocks automatic retries", async () => {
    const idempotency = ledger();
    const port = new MetaInstagramMessagingPort({
      pageId: "123456789",
      pageAccessToken: "page-token",
      graphApiVersion: "v27.0",
      idempotency,
      fetchImpl: async () => { throw new Error("network timeout"); }
    });
    await expect(port.send(input)).rejects.toBeInstanceOf(ExternalDeliveryOutcomeUnknownError);
    expect(idempotency.markUnknown).toHaveBeenCalledOnce();
  });

  it("rejects website delivery and invalid recipient references", async () => {
    const idempotency = ledger();
    const port = new MetaInstagramMessagingPort({
      pageId: "123456789",
      pageAccessToken: "page-token",
      graphApiVersion: "v27.0",
      idempotency,
      fetchImpl: async () => new Response("{}", { status: 200 })
    });
    await expect(port.send({ ...input, channel: "website" })).rejects.toThrow(TypeError);
    await expect(port.send({ ...input, recipientRef: "https://instagram.com/user" }))
      .rejects.toThrow(TypeError);
    expect(idempotency.reserve).not.toHaveBeenCalled();
  });
});
