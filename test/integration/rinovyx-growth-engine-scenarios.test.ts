import { describe, expect, it } from "vitest";
import {
  RINOVYX_GROWTH_CHANNELS,
  parseRinovyxGrowthTouch,
  recordRinovyxAttribution
} from "../../src/core/rinovyx-growth-engine.js";

const tenantId = "00000000-0000-4000-8000-000000000001";
const visitorKey = "b".repeat(64);
const eventId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("RINOVYX private Growth Engine acquisition scenarios", () => {
  it("covers every declared acquisition channel and preserves non-direct attribution", () => {
    let state = null as ReturnType<typeof recordRinovyxAttribution> | null;
    let sequence = 1;
    for (const channel of RINOVYX_GROWTH_CHANNELS.filter(value => value !== "direct")) {
      const touch = parseRinovyxGrowthTouch({
        eventId: eventId(sequence++), visitorKey, tenantId, channel,
        occurredAt: new Date(Date.UTC(2026, 11, 12, 10, sequence))
      });
      state = recordRinovyxAttribution(state, touch);
    }
    expect(state).not.toBeNull();
    expect(state!.firstTouch.channel).toBe("seller_social");
    expect(state!.lastNonDirectTouch?.channel).toBe("offline_qr");

    const direct = parseRinovyxGrowthTouch({
      eventId: eventId(sequence), visitorKey, tenantId, channel: "direct",
      occurredAt: new Date("2026-12-12T23:00:00Z")
    });
    const afterDirect = recordRinovyxAttribution(state, direct);
    expect(afterDirect.lastNonDirectTouch?.channel).toBe("offline_qr");
    expect(afterDirect.acceptedEventIds).toHaveLength(RINOVYX_GROWTH_CHANNELS.length);
  });

  it("rejects cross-visitor and cross-tenant attribution state reuse", () => {
    const first = parseRinovyxGrowthTouch({
      eventId: eventId(20), visitorKey, tenantId, channel: "seller_social",
      occurredAt: new Date("2026-12-12T10:00:00Z")
    });
    const state = recordRinovyxAttribution(null, first);
    expect(() => recordRinovyxAttribution(state, {
      ...first, eventId: eventId(21), visitorKey: "c".repeat(64)
    })).toThrow(/tenant or visitor boundaries/u);
    expect(() => recordRinovyxAttribution(state, {
      ...first, eventId: eventId(22), tenantId: "00000000-0000-4000-8000-000000000099"
    })).toThrow(/tenant or visitor boundaries/u);
  });
});
