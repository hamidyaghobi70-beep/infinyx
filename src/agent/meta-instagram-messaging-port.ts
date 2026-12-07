import { createHash } from "node:crypto";
import type { SalesDeliveryPort } from "./autonomous-sales-agent.js";

export interface MessageDeliveryIdempotencyPort {
  reserve(input: {
    readonly tenantId: string;
    readonly idempotencyKey: string;
    readonly contentHash: string;
  }): Promise<"reserved" | "already_sent" | "in_flight" | "unknown">;
  markSent(input: {
    readonly tenantId: string;
    readonly idempotencyKey: string;
    readonly providerMessageId: string;
  }): Promise<void>;
  markUnknown(input: {
    readonly tenantId: string;
    readonly idempotencyKey: string;
  }): Promise<void>;
}

export interface MetaInstagramMessagingOptions {
  readonly pageId: string;
  readonly pageAccessToken: string;
  readonly graphApiVersion: string;
  readonly idempotency: MessageDeliveryIdempotencyPort;
  readonly fetchImpl?: typeof fetch;
}

export class ExternalDeliveryOutcomeUnknownError extends Error {
  readonly code = "EXTERNAL_DELIVERY_OUTCOME_UNKNOWN";

  constructor() {
    super("The external messaging outcome is unknown; automatic retry is blocked.");
    this.name = "ExternalDeliveryOutcomeUnknownError";
  }
}

/**
 * Sends only RESPONSE messages to recipients who already initiated an
 * eligible conversation. A durable idempotency ledger is mandatory.
 */
export class MetaInstagramMessagingPort implements SalesDeliveryPort {
  private readonly pageId: string;
  private readonly token: string;
  private readonly version: string;
  private readonly idempotency: MessageDeliveryIdempotencyPort;
  private readonly fetchImpl: typeof fetch;

  constructor(options: MetaInstagramMessagingOptions) {
    if (!/^[0-9]{3,32}$/u.test(options.pageId) ||
        !options.pageAccessToken.trim() || options.pageAccessToken.length > 4096 ||
        !/^v[0-9]{1,2}\.[0-9]$/u.test(options.graphApiVersion)) {
      throw new TypeError("Meta Instagram messaging configuration is invalid.");
    }
    this.pageId = options.pageId;
    this.token = options.pageAccessToken;
    this.version = options.graphApiVersion;
    this.idempotency = options.idempotency;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async send(input: {
    readonly tenantId: string;
    readonly channel: "instagram" | "website";
    readonly recipientRef: string;
    readonly text: string;
    readonly idempotencyKey: string;
  }): Promise<{ readonly status: "sent" | "duplicate"; readonly providerMessageId?: string }> {
    if (input.channel !== "instagram" ||
        !/^[0-9]{1,64}$/u.test(input.recipientRef) ||
        !input.tenantId.trim() || input.tenantId.length > 256 ||
        !input.text.trim() || input.text.length > 1000 ||
        !input.idempotencyKey.trim() || input.idempotencyKey.length > 256) {
      throw new TypeError("Instagram response message is invalid.");
    }

    const contentHash = createHash("sha256").update(input.text, "utf8").digest("hex");
    const reservation = await this.idempotency.reserve({
      tenantId: input.tenantId,
      idempotencyKey: input.idempotencyKey,
      contentHash
    });
    if (reservation === "already_sent" || reservation === "in_flight") {
      return { status: "duplicate" };
    }
    if (reservation !== "reserved") throw new ExternalDeliveryOutcomeUnknownError();

    const url = "https://graph.facebook.com/" + this.version + "/" + this.pageId + "/messages";
    try {
      const response = await this.fetchImpl(url, {
        method: "POST",
        redirect: "error",
        headers: {
          authorization: "Bearer " + this.token,
          "content-type": "application/json"
        },
        body: JSON.stringify({
          recipient: { id: input.recipientRef },
          messaging_type: "RESPONSE",
          message: { text: input.text }
        })
      });
      if (!response.ok) throw new ExternalDeliveryOutcomeUnknownError();
      const payload: unknown = await response.json();
      if (typeof payload !== "object" || payload === null || Array.isArray(payload) ||
          typeof (payload as Record<string, unknown>).message_id !== "string") {
        throw new ExternalDeliveryOutcomeUnknownError();
      }
      const providerMessageId = (payload as Record<string, unknown>).message_id as string;
      await this.idempotency.markSent({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        providerMessageId
      });
      return { status: "sent", providerMessageId };
    } catch {
      try {
        await this.idempotency.markUnknown({
          tenantId: input.tenantId,
          idempotencyKey: input.idempotencyKey
        });
      } catch {
        // Preserve the unknown-outcome result; never retry a possibly delivered message.
      }
      throw new ExternalDeliveryOutcomeUnknownError();
    }
  }
}
