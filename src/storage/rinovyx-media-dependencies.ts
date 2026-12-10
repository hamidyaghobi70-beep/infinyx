import type { MalwareScanner } from "../security/clamav-instream-scanner.js";
import type { PrivateMediaStore } from "./private-media-store.js";

export interface ProductImageScanInput {
  readonly tenantId: string;
  readonly imageId: string;
  readonly objectKey: string;
  readonly sha256: string;
  readonly detectedMime: string;
  readonly byteSize: number;
}

export interface BuyerReceiptScanInput {
  readonly tokenHash: Buffer;
  readonly receiptId: string;
  readonly objectKey: string;
  readonly sha256: string;
  readonly detectedMime: string;
  readonly byteSize: number;
  readonly correlationId: string;
}

export type TrustedScanOutcome =
  | { readonly status: "clean" }
  | { readonly status: "rejected" }
  | { readonly status: "unavailable" };

export interface RinovyxTrustedUploadProcessor {
  /**
   * Must run in an isolated scanner/verifier service with its own database identity.
   * It re-reads and hashes the immutable quarantined object, scans those exact bytes,
   * records the attestation and state transition, then promotes only on success.
   */
  processProductImage(input: ProductImageScanInput): Promise<TrustedScanOutcome>;
  processBuyerReceipt(input: BuyerReceiptScanInput): Promise<
    | { readonly kind: "recorded"; readonly receiptId?: string; readonly paymentStatus?: string }
    | { readonly kind: "duplicate"; readonly receiptId?: string }
    | { readonly kind: "already_submitted"; readonly receiptId?: string }
    | { readonly kind: "not_found" }
  >;
}

export interface RinovyxMediaDependencies {
  readonly store: PrivateMediaStore;
  readonly scanner: MalwareScanner;
  /** Omit until a separately authenticated scanner/verifier service is configured. */
  readonly trustedProcessor?: RinovyxTrustedUploadProcessor;
}
