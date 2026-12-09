import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";
import type { MalwareScanner } from "../security/clamav-instream-scanner.js";
import type { PrivateMediaStore } from "../storage/private-media-store.js";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

export interface RinovyxProductImageDependencies {
  readonly store: PrivateMediaStore;
  readonly scanner: MalwareScanner;
}

interface ProductImageRow {
  readonly image_id: string;
  readonly product_id: string;
  readonly detected_mime: string;
  readonly byte_size: string;
  readonly sha256: string;
  readonly created_at: Date | string;
}

function tenantId(request: Request, response: Response): string | null {
  const value = request.query.tenantId;
  if (typeof value !== "string" || !value.trim() || value.length > 256 || CONTROL.test(value)) {
    response.status(400).json({ error: "invalid_tenant_selector" });
    return null;
  }
  return value;
}

function operationError(response: Response, error: unknown): void {
  if (error instanceof TenantAuthorizationError) response.status(404).json({ error: "tenant_not_found" });
  else if (error instanceof TenantPersistenceError) response.status(503).json({ error: "tenant_service_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}

async function detectImageMime(store: PrivateMediaStore, key: string): Promise<string | null> {
  const stream = store.openQuarantined(key);
  const prefix: Buffer[] = [];
  let length = 0;
  try {
    for await (const chunk of stream) {
      const bytes = Buffer.from(chunk);
      const take = bytes.subarray(0, 16 - length);
      prefix.push(take);
      length += take.length;
      if (length >= 16) break;
    }
  } finally {
    stream.destroy();
  }
  const header = Buffer.concat(prefix);
  if (header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return "image/jpeg";
  if (header.length >= 8 && header.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return "image/png";
  if (header.length >= 12 && header.toString("ascii", 0, 4) === "RIFF" &&
      header.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

/** Authenticated, tenant-scoped product image upload and private retrieval. */
export function createRinovyxProductImageRouter(
  pool: Pool,
  dependencies?: RinovyxProductImageDependencies
): Router {
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  router.post("/store/products/:productId/images", async (request: Request, response: Response): Promise<void> => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const selectedTenantId = tenantId(request, response);
    if (!selectedTenantId) return;
    const productId = request.params.productId;
    if (typeof productId !== "string" || !UUID.test(productId)) {
      response.status(400).json({ error: "invalid_product_id" }); return;
    }
    if (!dependencies) {
      response.status(503).set("Cache-Control", "no-store, private")
        .json({ error: "product_image_storage_unavailable" });
      return;
    }
    const mediaType = request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
    if (!mediaType || !["application/octet-stream", "image/jpeg", "image/png", "image/webp"].includes(mediaType)) {
      response.status(415).json({ error: "unsupported_image_content_type" }); return;
    }
    const declaredLength = request.headers["content-length"];
    if (declaredLength && (!/^[0-9]+$/u.test(declaredLength) || Number(declaredLength) > MAX_IMAGE_BYTES)) {
      response.status(413).json({ error: "image_too_large", maxBytes: MAX_IMAGE_BYTES }); return;
    }

    const correlationId = randomUUID();
    try {
      const productExists = await runAuthorizedTenantOperation({
        pool: tenantPool, principal, tenantId: selectedTenantId, resourceTenantId: selectedTenantId,
        permission: "product.update", audit: { sink: auditSink, correlationId },
        execute: async tx => (await tx.query<{ product_id: string }>(
          "SELECT product_id::text AS product_id FROM products WHERE tenant_id = $1 AND product_id = $2::uuid AND archived_at IS NULL",
          [selectedTenantId, productId]
        )).length === 1
      });
      if (!productExists) { response.status(404).json({ error: "product_not_found" }); return; }

      let stored;
      try {
        stored = await dependencies.store.putQuarantined(request, MAX_IMAGE_BYTES);
      } catch (error) {
        if (error instanceof Error && error.message === "media_too_large") {
          response.status(413).json({ error: "image_too_large", maxBytes: MAX_IMAGE_BYTES });
        } else {
          response.status(503).json({ error: "image_upload_unavailable" });
        }
        return;
      }
      if (stored.byteSize < 1) {
        await dependencies.store.delete(stored.objectKey);
        response.status(400).json({ error: "empty_image_file" });
        return;
      }
      const detectedMime = await detectImageMime(dependencies.store, stored.objectKey);
      if (!detectedMime) {
        await dependencies.store.delete(stored.objectKey);
        response.status(415).json({ error: "unsupported_image_file" });
        return;
      }

      const imageId = randomUUID();
      await runAuthorizedTenantOperation({
        pool: tenantPool, principal, tenantId: selectedTenantId, resourceTenantId: selectedTenantId,
        permission: "product.update", audit: { sink: auditSink, correlationId },
        execute: async tx => {
          await tx.query(
            `INSERT INTO rinovyx_product_images
               (image_id, tenant_id, product_id, object_key, sha256, detected_mime,
                byte_size, uploaded_by_user_id, scan_status)
             VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7, $8::uuid, 'quarantined')`,
            [imageId, selectedTenantId, productId, stored.objectKey, stored.sha256,
              detectedMime, stored.byteSize, principal.userId]
          );
          await recordSecurityAuditEvent(auditSink, {
            type: "privileged.action", outcome: "succeeded", correlationId,
            actorUserId: principal.userId, tenantId: selectedTenantId,
            resourceType: "product_image", resourceId: imageId
          }, tx);
        }
      });

      const scan = await dependencies.scanner.scan(dependencies.store.openQuarantined(stored.objectKey));
      if (scan.status === "infected") {
        await runAuthorizedTenantOperation({
          pool: tenantPool, principal, tenantId: selectedTenantId, resourceTenantId: selectedTenantId,
          permission: "product.update", audit: { sink: auditSink, correlationId },
          execute: async tx => {
            const transition = await tx.query<{ changed: boolean }>(
              "SELECT public.rinovyx_transition_product_image_scan($1, $2::uuid, 'rejected') AS changed",
              [selectedTenantId, imageId]
            );
            if (transition[0]?.changed !== true) throw new Error("Product image scan transition was not applied.");
            await recordSecurityAuditEvent(auditSink, {
              type: "privileged.action", outcome: "denied", correlationId,
              actorUserId: principal.userId, tenantId: selectedTenantId,
              resourceType: "product_image", resourceId: imageId
            }, tx);
          }
        });
        response.status(422).json({ error: "image_rejected_by_security_scan" });
        return;
      }
      if (scan.status !== "clean") {
        response.status(503).set("Cache-Control", "no-store, private")
          .json({ error: "image_security_scan_unavailable", scanStatus: scan.status });
        return;
      }

      await dependencies.store.promoteClean(stored.objectKey);
      await runAuthorizedTenantOperation({
        pool: tenantPool, principal, tenantId: selectedTenantId, resourceTenantId: selectedTenantId,
        permission: "product.update", audit: { sink: auditSink, correlationId },
        execute: async tx => {
          const transition = await tx.query<{ changed: boolean }>(
            "SELECT public.rinovyx_transition_product_image_scan($1, $2::uuid, 'clean') AS changed",
            [selectedTenantId, imageId]
          );
          if (transition[0]?.changed !== true) throw new Error("Product image scan transition was not applied.");
          await recordSecurityAuditEvent(auditSink, {
            type: "privileged.action", outcome: "succeeded", correlationId,
            actorUserId: principal.userId, tenantId: selectedTenantId,
            resourceType: "product_image", resourceId: imageId
          }, tx);
        }
      });
      response.status(201).set("Cache-Control", "no-store, private").json({
        image: { imageId, productId, mimeType: detectedMime, byteSize: stored.byteSize, status: "clean" }
      });
    } catch (error) {
      operationError(response, error);
    }
  });

  router.get("/store/products/:productId/images", async (request: Request, response: Response): Promise<void> => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const selectedTenantId = tenantId(request, response);
    if (!selectedTenantId) return;
    const productId = request.params.productId;
    if (typeof productId !== "string" || !UUID.test(productId)) {
      response.status(400).json({ error: "invalid_product_id" }); return;
    }
    try {
      const images = await runAuthorizedTenantOperation({
        pool: tenantPool, principal, tenantId: selectedTenantId, resourceTenantId: selectedTenantId,
        permission: "product.read", audit: { sink: auditSink, correlationId: randomUUID() },
        execute: tx => tx.query<ProductImageRow>(
          `SELECT image_id::text AS image_id, product_id::text AS product_id,
                  detected_mime, byte_size::text AS byte_size, sha256, created_at
             FROM rinovyx_product_images
            WHERE tenant_id = $1 AND product_id = $2::uuid
              AND scan_status = 'clean' AND archived_at IS NULL
            ORDER BY created_at, image_id`,
          [selectedTenantId, productId]
        )
      });
      response.status(200).set("Cache-Control", "no-store, private").json({
        images: images.map(image => ({
          imageId: image.image_id, productId: image.product_id,
          mimeType: image.detected_mime, byteSize: Number(image.byte_size),
          sha256: image.sha256,
          createdAt: image.created_at instanceof Date ? image.created_at.toISOString() : new Date(image.created_at).toISOString()
        }))
      });
    } catch (error) { operationError(response, error); }
  });

  router.get("/store/product-images/:imageId/content", async (request: Request, response: Response): Promise<void> => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const selectedTenantId = tenantId(request, response);
    if (!selectedTenantId) return;
    const imageId = request.params.imageId;
    if (typeof imageId !== "string" || !UUID.test(imageId)) {
      response.status(400).json({ error: "invalid_image_id" }); return;
    }
    if (!dependencies) {
      response.status(503).set("Cache-Control", "no-store, private")
        .json({ error: "product_image_storage_unavailable" });
      return;
    }
    try {
      const image = await runAuthorizedTenantOperation({
        pool: tenantPool, principal, tenantId: selectedTenantId, resourceTenantId: selectedTenantId,
        permission: "product.read", audit: { sink: auditSink, correlationId: randomUUID() },
        execute: async tx => {
          const rows = await tx.query<{ object_key: string; detected_mime: string }>(
            `SELECT object_key, detected_mime FROM rinovyx_product_images
              WHERE tenant_id = $1 AND image_id = $2::uuid
                AND scan_status = 'clean' AND archived_at IS NULL`,
            [selectedTenantId, imageId]
          );
          return rows[0] ?? null;
        }
      });
      if (!image) { response.status(404).json({ error: "product_image_not_found" }); return; }
      response.status(200).set({
        "Content-Type": image.detected_mime,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Content-Disposition": "inline"
      });
      const stream = dependencies.store.openClean(image.object_key);
      stream.on("error", () => {
        if (!response.headersSent) response.status(503).end();
        else response.destroy();
      });
      stream.pipe(response);
    } catch (error) { operationError(response, error); }
  });

  return router;
}
