import type { MetaProviderConnectionRecord } from "../persistence/meta-provider-connection-repository.js";
import { refreshAndRotateMetaInstagramConnection, type MetaInstagramTokenRotationOutcome } from "./meta-instagram-token-rotation.js";

export interface MetaInstagramRefreshClaim {
  readonly tenantId: string;
  readonly providerAccountId: string;
  readonly leaseId: string;
}
export interface MetaInstagramRefreshWork {
  readonly connection: MetaProviderConnectionRecord;
  readonly encryptionKey: Buffer;
  /** Must compare-and-set the token while this exact tenant/account lease is still active. */
  readonly persist: (
    rotation: Parameters<typeof refreshAndRotateMetaInstagramConnection>[0]["persist"] extends (value: infer T) => Promise<boolean> ? T : never,
    claim: MetaInstagramRefreshClaim
  ) => Promise<boolean>;
}
export type MetaInstagramRefreshClaimOutcome = MetaInstagramTokenRotationOutcome | "failed";
export interface MetaInstagramRefreshWorkerPort {
  /** Must atomically claim due credentials across tenants with a bounded lease. */
  claimDue(input: { readonly limit: number; readonly leaseSeconds: number }): Promise<readonly MetaInstagramRefreshClaim[]>;
  /** Opens one claim inside its tenant-scoped authorization boundary. */
  loadClaimed(claim: MetaInstagramRefreshClaim): Promise<MetaInstagramRefreshWork | null>;
  /** Records a classified outcome and releases the lease atomically; no secrets/errors. */
  finishClaim(claim: MetaInstagramRefreshClaim, outcome: MetaInstagramRefreshClaimOutcome): Promise<void>;
}
export interface MetaInstagramRefreshWorkerResult {
  readonly claimed: number;
  readonly rotated: number;
  readonly conflicts: number;
  readonly failed: number;
}

/** One bounded pass. The host supplies durable scheduling, DB leasing and the restricted worker role. */
export async function runMetaInstagramTokenRefreshWorker(input: {
  readonly port: MetaInstagramRefreshWorkerPort;
  readonly batchSize?: number;
  readonly concurrency?: number;
  readonly leaseSeconds?: number;
  readonly now?: Date;
  readonly fetcher?: typeof fetch;
}): Promise<MetaInstagramRefreshWorkerResult> {
  const batchSize = input.batchSize ?? 25;
  const concurrency = input.concurrency ?? 3;
  const leaseSeconds = input.leaseSeconds ?? 120;
  if (!input || !input.port ||
      !Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 100 ||
      !Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 10 ||
      !Number.isSafeInteger(leaseSeconds) || leaseSeconds < 30 || leaseSeconds > 900 ||
      (input.now !== undefined && (!(input.now instanceof Date) || !Number.isFinite(input.now.getTime())))) {
    throw new TypeError("Invalid Meta Instagram refresh worker configuration.");
  }
  const claims = await input.port.claimDue({ limit: batchSize, leaseSeconds });
  if (!Array.isArray(claims) || claims.length > batchSize ||
      claims.some(c => !c || typeof c.tenantId !== "string" || !c.tenantId ||
        typeof c.providerAccountId !== "string" || !c.providerAccountId ||
        typeof c.leaseId !== "string" || !c.leaseId)) {
    throw new Error("Invalid Meta Instagram refresh claims.");
  }
  // A durable work row is unique per tenant/account. Different lease IDs
  // for the same row in one batch are still duplicate work and could race
  // token rotation or lease completion.
  const claimKeys = new Set<string>();
  for (const claim of claims) {
    const key = JSON.stringify([claim.tenantId, claim.providerAccountId]);
    if (claimKeys.has(key)) {
      throw new Error("Duplicate Meta Instagram refresh work item.");
    }
    claimKeys.add(key);
  }
  const counts = { rotated: 0, conflicts: 0, failed: 0 };
  let next = 0;
  const runners = Array.from({ length: Math.min(concurrency, claims.length) }, async () => {
    while (next < claims.length) {
      const claim = claims[next++];
      if (!claim) continue;
      let outcome: MetaInstagramRefreshClaimOutcome = "failed";
      try {
        const work = await input.port.loadClaimed(claim);
        if (work && work.connection.tenantId === claim.tenantId &&
            work.connection.providerAccountId === claim.providerAccountId) {
          outcome = await refreshAndRotateMetaInstagramConnection({
            connection: work.connection,
            encryptionKey: work.encryptionKey,
            // Bind persistence to the exact lease returned by claimDue. The adapter
            // must include this tuple in its database compare-and-set operation.
            persist: rotation => work.persist(rotation, claim),
            ...(input.now === undefined ? {} : { now: input.now }),
            ...(input.fetcher === undefined ? {} : { fetcher: input.fetcher })
          });
        }
      } catch {
        outcome = "failed";
      }
      try {
        await input.port.finishClaim(claim, outcome);
        if (outcome === "rotated") counts.rotated += 1;
        else if (outcome === "conflict") counts.conflicts += 1;
        else counts.failed += 1;
      } catch {
        counts.failed += 1;
      }
    }
  });
  await Promise.all(runners);
  return Object.freeze({ claimed: claims.length, ...counts });
}
