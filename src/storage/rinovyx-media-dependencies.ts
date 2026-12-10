import type { MalwareScanner } from "../security/clamav-instream-scanner.js";
import type { PrivateMediaStore } from "./private-media-store.js";

/**
 * The API supplies only an opaque database identifier. The isolated verifier
 * must resolve the immutable upload row itself and derive tenant/object/digest/
 * MIME/size from trusted database and storage reads.
 */
export interface ProductImageScanInput {
  readonly imageId: string;
}

export type TrustedScanOutcome =
  | { readonly status: "clean" }
  | { readonly status: "rejected" }
  | { readonly status: "unavailable" };

export interface RinovyxTrustedUploadProcessor {
  /**
   * Must run in an isolated scanner/verifier service with its own database identity.
   * It resolves imageId against the immutable upload row, reopens the stored object,
   * computes the digest and MIME itself, scans those exact bytes, records the
   * attestation and state transition, then promotes only on success.
   */
  processProductImage(input: ProductImageScanInput): Promise<TrustedScanOutcome>;
}

export interface RinovyxMediaDependencies {
  readonly store: PrivateMediaStore;
  readonly scanner: MalwareScanner;
  /** Omit until a separately authenticated scanner/verifier service is configured. */
  readonly trustedProcessor?: RinovyxTrustedUploadProcessor;
}
