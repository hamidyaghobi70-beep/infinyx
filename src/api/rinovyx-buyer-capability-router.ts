import { createHash, randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool, PoolClient } from "pg";
import type { RinovyxMediaDependencies } from "../storage/rinovyx-media-dependencies.js";

const TOKEN = /^[A-Za-z0-9_-]{40,128}$/u;
const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;

function capabilityHash(request: Request): Buffer | null {
  const authorization = request.get("authorization");
  const match = typeof authorization === "string"
    ? /^Bearer ([A-Za-z0-9_-]{40,128})$/u.exec(authorization)
    : null;
  if (!match || !TOKEN.test(match[1]!)) return null;
  return createHash("sha256").update(match[1]!, "utf8").digest();
}

async function detectReceiptMime(store: RinovyxMediaDependencies["store"], objectKey: string): Promise<string | null> {
  const stream = store.openQuarantined(objectKey);
  const chunks: Buffer[] = [];
  let length = 0;
  try {
    for await (const chunk of stream) {
      const bytes = Buffer.from(chunk);
      const take = bytes.subarray(0, 8 - length);
      chunks.push(take);
      length += take.length;
      if (length >= 8) break;
    }
  } finally {
    stream.destroy();
  }
  const header = Buffer.concat(chunks);
  if (header.length >= 5 && header.toString("ascii", 0, 5) === "%PDF-") return "application/pdf";
  if (header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return "image/jpeg";
  if (header.length >= 8 && header.equals(Buffer.from([137,80,78,71,13,10,26,10]))) return "image/png";
  return null;
}

/**
 * Public buyer capability API. A capability grants access to exactly one
 * checkout. It is never accepted in a query string and is never logged.
 */
export function createRinovyxBuyerCapabilityRouter(
  pool: Pool,
  media?: RinovyxMediaDependencies
): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();

  router.get("/checkouts/status", (request: Request, response: Response): void => {
    response.set("Cache-Control", "no-store, private");
    const tokenHash = capabilityHash(request);
    if (!tokenHash) {
      response.status(404).json({ error: "checkout_not_found" });
      return;
    }
    void (async () => {
      let client: PoolClient | undefined;
      try {
        client = await pool.connect();
        await client.query("BEGIN READ ONLY");
        await client.query("SELECT set_config('app.tenant_id', '', true)");
        await client.query("SELECT set_config('app.user_id', '', true)");
        const result = await client.query<{ checkout: Record<string, unknown> | null }>(
          "SELECT public.rinovyx_buyer_checkout_status($1::bytea) AS checkout",
          [tokenHash]
        );
        await client.query("COMMIT");
        const checkout = result.rows[0]?.checkout ?? null;
        if (!checkout) response.status(404).json({ error: "checkout_not_found" });
        else response.status(200).json({ checkout });
      } catch {
        if (client) {
          try { await client.query("ROLLBACK"); } catch { /* connection is discarded below */ }
        }
        if (!response.headersSent) response.status(503).json({ error: "buyer_checkout_unavailable" });
      } finally {
        client?.release();
      }
    })();
  });

  router.post("/checkouts/receipt", async (request: Request, response: Response): Promise<void> => {
    response.set("Cache-Control", "no-store, private");
    const tokenHash = capabilityHash(request);
    if (!tokenHash) { response.status(404).json({ error: "checkout_not_found" }); return; }
    if (!media) {
      response.status(503).json({ error: "receipt_upload_unavailable" });
      return;
    }
    const contentType = request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
    if (!contentType || !["application/octet-stream", "image/jpeg", "image/png", "application/pdf"].includes(contentType)) {
      response.status(415).json({ error: "unsupported_receipt_content_type" });
      return;
    }
    const declaredLength = request.headers["content-length"];
    if (declaredLength && (!/^[0-9]+$/u.test(declaredLength) || Number(declaredLength) > MAX_RECEIPT_BYTES)) {
      response.status(413).json({ error: "receipt_too_large", maxBytes: MAX_RECEIPT_BYTES });
      return;
    }

    let objectKey: string | undefined;
    try {
      const stored = await media.store.putQuarantined(request, MAX_RECEIPT_BYTES);
      objectKey = stored.objectKey;
      if (stored.byteSize < 1) {
        await media.store.delete(objectKey);
        response.status(400).json({ error: "empty_receipt_file" });
        return;
      }
      const detectedMime = await detectReceiptMime(media.store, objectKey);
      if (!detectedMime) {
        await media.store.delete(objectKey);
        response.status(415).json({ error: "unsupported_receipt_file" });
        return;
      }
      const scan = await media.scanner.scan(media.store.openQuarantined(objectKey));
      if (scan.status === "infected") {
        await media.store.delete(objectKey);
        response.status(422).json({ error: "receipt_rejected_by_security_scan" });
        return;
      }
      if (scan.status !== "clean") {
        await media.store.delete(objectKey);
        if (scan.status === "too_large") {
          response.status(413).json({ error: "receipt_too_large", maxBytes: MAX_RECEIPT_BYTES });
        } else {
          response.status(503).json({ error: "receipt_security_scan_unavailable" });
        }
        return;
      }

      await media.store.promoteClean(objectKey);
      const receiptId = randomUUID();
      const correlationId = randomUUID();
      const recorded = await pool.query<{ receipt: { kind?: string; receiptId?: string; paymentStatus?: string } }>(
        "SELECT public.rinovyx_buyer_record_clean_receipt($1::bytea,$2::uuid,$3,$4,$5,$6,$7::uuid) AS receipt",
        [tokenHash, receiptId, objectKey, stored.sha256, detectedMime, stored.byteSize, correlationId]
      );
      const result = recorded.rows[0]?.receipt;
      if (result?.kind === "duplicate") {
        await media.store.delete(objectKey);
        response.status(200).json({ status: "receipt_already_submitted" });
        return;
      }
      if (result?.kind === "already_submitted") {
        await media.store.delete(objectKey);
        response.status(409).json({ error: "receipt_already_under_review" });
        return;
      }
      if (result?.kind !== "recorded") {
        await media.store.delete(objectKey);
        response.status(404).json({ error: "checkout_not_found" });
        return;
      }
      response.status(201).json({
        receipt: { receiptId: result.receiptId ?? receiptId, status: "submitted" },
        paymentStatus: result.paymentStatus ?? "receipt_submitted",
        message: "رسید دریافت شد؛ تأیید پرداخت پس از بررسی مستقل واحد مالی انجام می‌شود."
      });
    } catch {
      if (objectKey) await media.store.delete(objectKey).catch(() => undefined);
      if (!response.headersSent) response.status(503).json({ error: "receipt_upload_unavailable" });
    }
  });

  return router;
}
