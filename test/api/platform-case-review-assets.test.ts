import { Script } from "node:vm";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../src/api/app.js";

class FakeElement {
  children: FakeElement[] = [];
  listeners: Record<string, () => void> = {};
  attributes: Record<string, string> = {};
  dataset: Record<string, string> = {};
  className = "";
  type = "";
  private ownText = "";

  constructor(readonly tagName: string) {}
  append(...children: FakeElement[]) { this.children.push(...children); }
  replaceChildren(...children: FakeElement[]) { this.children = children; this.ownText = ""; }
  addEventListener(name: string, callback: () => void) { this.listeners[name] = callback; }
  setAttribute(name: string, value: string) { this.attributes[name] = value; }
  get textContent() { return this.ownText + this.children.map(child => child.textContent).join(""); }
  set textContent(value: string) { this.ownText = value; this.children = []; }
}

describe("RINOVYX platform case-review browser assets", () => {
  it("serves the read-only Persian case-review page and valid client script", async () => {
    const page = await request(app).get("/platform/customer-cases");
    const script = await request(app).get("/platform-cases.js");
    expect(page.status).toBe(200);
    expect(page.headers["cache-control"]).toBe("no-store");
    expect(page.headers["x-frame-options"]).toBe("DENY");
    expect(page.text).toContain("فقط‌خواندنی");
    expect(page.text).toContain("هیچ عملیات مالی");
    expect(script.status).toBe(200);
    expect(script.headers["x-content-type-options"]).toBe("nosniff");
    expect(() => new Script(script.text)).not.toThrow();
    expect(script.text).toContain("sequence!==queueRequest");
    expect(page.text).toContain('id="reviews-queue"');
    expect(page.text).toContain('id="review-detail"');
    expect(script.text).toContain("/customer-reviews?limit=50");
    expect(script.text).toContain('"/customer-reviews/"+encodeURIComponent(id)+"/moderate"');
  });

  it("ignores older queue responses when a later manual refresh has already completed", async () => {
    const script = await request(app).get("/platform-cases.js");
    expect(script.status).toBe(200);

    const ids = ["queue", "queue-status", "detail", "detail-status", "refresh",
      "reviews-queue", "reviews-queue-status", "review-detail", "review-detail-status", "reviews-refresh"];
    const elements = Object.fromEntries(ids.map(id => [id, new FakeElement(id)]));
    const pending: Array<(response: { status: number; ok: boolean; json: () => Promise<unknown> }) => void> = [];
    const context = {
      document: {
        getElementById: (id: string) => elements[id] ?? null,
        createElement: (tag: string) => new FakeElement(tag)
      },
      location: { assign() {} },
      fetch: (url: string) => url.includes("/customer-reviews")
        ? Promise.resolve({ status: 200, ok: true, json: async () => ({ reviews: [] }) })
        : new Promise(resolve => pending.push(resolve))
    };

    new Script(script.text).runInNewContext(context);
    expect(pending).toHaveLength(1);
    elements.refresh.listeners.click();
    elements.refresh.listeners.click();
    expect(pending).toHaveLength(3);

    const response = (caseId: string) => ({
      status: 200,
      ok: true,
      json: async () => ({
        cases: [{
          caseId, tenantId: "tenant-test", caseType: "complaint", state: "open",
          submittedAt: null, reasonCode: "delivery_issue"
        }]
      })
    });
    const settle = async () => { for (let index = 0; index < 12; index++) await Promise.resolve(); };

    pending[2](response("newest-case"));
    await settle();
    expect(elements.queue.textContent).toContain("newest-case");

    pending[0](response("stale-case"));
    await settle();
    expect(elements.queue.textContent).toContain("newest-case");
    expect(elements.queue.textContent).not.toContain("stale-case");

    pending[1](response("middle-case"));
    await settle();
    expect(elements.queue.textContent).toContain("newest-case");
    expect(elements.queue.textContent).not.toContain("middle-case");
  });
});
