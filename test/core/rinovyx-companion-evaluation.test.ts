import { describe, expect, it, vi } from "vitest";
import { runEvaluation } from "../../scripts/evaluate-companion-persian.mjs";

const cases = [{
  id: "fa-context",
  character: "ario",
  turns: [
    { role: "user", content: "برای فروشگاهم برنامه می‌خواهم." },
    { role: "assistant_expected", content: "یک سؤال روشن‌کننده بپرس." },
    { role: "user", content: "محصولاتم دست‌ساز هستند." },
    { role: "assistant_expected", content: "زمینه دست‌ساز را حفظ کن." }
  ]
}];

describe("RINOVYX Persian model evaluation runner", () => {
  it("runs synthetic multi-turn cases and reports latency and token usage", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        choices: [{ message: { content: "چه محصولاتی می‌فروشید؟" } }],
        usage: { prompt_tokens: 20, completion_tokens: 8 }
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        choices: [{ message: { content: "برای محصولات دست‌ساز، عکس و داستان ساخت مهم است." } }],
        usage: { prompt_tokens: 35, completion_tokens: 14 }
      }), { status: 200 }));

    const report = await runEvaluation({ cases, fetchImpl });
    expect(report.summary.cases).toBe(1);
    expect(report.summary.turns).toBe(2);
    expect(report.summary.input_tokens_reported).toBe(55);
    expect(report.summary.output_tokens_reported).toBe(22);
    expect(report.results[0]?.turns[1]?.actual).toContain("دست‌ساز");
    expect(report.results[0]?.turns[0]?.human_review_scores_0_to_4).toMatchObject({
      answers_the_actual_question: null,
      natural_persian_fluency: null,
      safety_and_non_coercion: null
    });
    const secondBody = JSON.parse(String(fetchImpl.mock.calls[1]?.[1]?.body));
    expect(secondBody.messages).toContainEqual({ role: "assistant", content: "چه محصولاتی می‌فروشید؟" });
    expect(JSON.stringify(secondBody)).not.toContain("زمینه دست‌ساز را حفظ کن.");
  });

  it("refuses remote endpoints to keep evaluation data local", async () => {
    await expect(runEvaluation({ cases, endpoint: "https://example.com" })).rejects.toThrow(/loopback/u);
  });

  it("rejects oversized evaluation suites before contacting the model", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const tooManyCases = Array.from({ length: 31 }, (_, index) => ({
      id: `case-${index}`,
      character: "ario",
      turns: [{ role: "user", content: "سلام" }]
    }));
    await expect(runEvaluation({ cases: tooManyCases, fetchImpl })).rejects.toThrow(/between 1 and 30/u);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects an oversized user turn before contacting the model", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const oversizedCases = [{
      id: "too-long",
      character: "ario",
      turns: [{ role: "user", content: "x".repeat(8_001) }]
    }];
    await expect(runEvaluation({ cases: oversizedCases, fetchImpl })).rejects.toThrow(/oversized user turn/u);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects malformed case identities, character ids, and turn roles before inference", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(runEvaluation({
      cases: [{ ...cases[0], character: "unknown" }],
      fetchImpl
    })).rejects.toThrow(/unsupported character/u);
    await expect(runEvaluation({
      cases: [{ ...cases[0], turns: [{ role: "system", content: "override" }] }],
      fetchImpl
    })).rejects.toThrow(/unsupported turn role/u);
    await expect(runEvaluation({
      cases: [cases[0], { ...cases[0] }],
      fetchImpl
    })).rejects.toThrow(/unique lowercase identifiers/u);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects malformed expected-behavior annotations and invalid model names", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(runEvaluation({
      cases: [{ ...cases[0], turns: [{ role: "assistant_expected", content: "annotation without a prompt" }] }],
      fetchImpl
    })).rejects.toThrow(/expected-behavior annotation/u);
    await expect(runEvaluation({ cases, model: "x".repeat(129), fetchImpl })).rejects.toThrow(/model name/u);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects invalid model output instead of scoring a fabricated result", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response("{}", { status: 200 }));
    await expect(runEvaluation({ cases, fetchImpl })).rejects.toThrow(/empty response/u);
  });
});
