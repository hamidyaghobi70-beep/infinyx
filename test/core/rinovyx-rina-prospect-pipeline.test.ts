import { describe, expect, it, vi } from "vitest";
import { runRinovyxRinaProspectPipeline } from "../../src/core/rinovyx-rina-prospect-pipeline.js";
import type { RinovyxRinaLeadSignal } from "../../src/core/rinovyx-rina-lead-scoring.js";

const signal: RinovyxRinaLeadSignal = {
  source: "instagram", publicUrl: "https://www.instagram.com/p/qualified/",
  observedAt: "2026-12-23T10:00:00.000Z", categoryMatch: "exact",
  intent: "asking_for_price", sellerCanFulfil: true,
  sourceAllowsBusinessUse: true, explicitBusinessContactInvitation: true
};

describe("Rina dual-track prospect pipeline", () => {
  it("persists qualified results from both tracks through the seller-scoped queue port", async () => {
    const discover = vi.fn(async (_input: {
      readonly mode: "related_pages" | "buyer_intent"; readonly query: string;
      readonly category: string; readonly limit: number; readonly signal: AbortSignal;
    }) => [_input.mode === "buyer_intent"
      ? { ...signal, publicUrl: signal.publicUrl + "?utm_source=feed&igshid=tracking" }
      : signal]);
    const ingest = vi.fn(async (_scope: { tenantId: string; subjectId: string }, signals: readonly RinovyxRinaLeadSignal[]) => ({
      inserted: signals.length, refreshed: 0
    }));
    const result = await runRinovyxRinaProspectPipeline({
      tenantId: "tenant-1", subjectId: "user-1", query: "کیف چرمی",
      category: "apparel_bags_shoes",
      adapters: [{
        source: "instagram", enabled: true,
        authorization: { businessUseApproved: true, approvalReference: "META-REVIEW-001" },
        supportedModes: ["related_pages", "buyer_intent"], maxResults: 10, discover
      }],
      queue: { ingest },
      now: new Date("2026-12-23T11:00:00.000Z")
    });
    expect(result.tracks).toHaveLength(2);
    // The same public URL returned by both discovery tracks is persisted once.
    expect(result.persistence).toEqual({ inserted: 1, refreshed: 0 });
    expect(ingest).toHaveBeenCalledTimes(1);
    expect(ingest.mock.calls[0]?.[0]).toEqual({ tenantId: "tenant-1", subjectId: "user-1" });
    expect(ingest.mock.calls[0]?.[1]).toHaveLength(1);
  });

  it("does not call persistence when no approved sources are available", async () => {
    const ingest = vi.fn();
    const result = await runRinovyxRinaProspectPipeline({
      tenantId: "tenant-1", subjectId: "user-1", query: "کیف",
      category: "apparel_bags_shoes", adapters: [], queue: { ingest }
    });
    expect(result.persistence).toEqual({ inserted: 0, refreshed: 0 });
    expect(ingest).not.toHaveBeenCalled();
  });

  it("fails closed when seller scope or durable queue is absent", async () => {
    await expect(runRinovyxRinaProspectPipeline({
      tenantId: "", subjectId: "user-1", query: "کیف",
      category: "apparel_bags_shoes", adapters: [], queue: { ingest: vi.fn() }
    })).rejects.toThrow();
  });
});
