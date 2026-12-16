import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RinovyxLocalAgentOrchestrator } from "../../src/core/rinovyx-local-agent-orchestrator.js";
import { RINOVYX_MARKETING_PERSIAN_GOLDEN_CORPUS } from "../fixtures/rinovyx-marketing-persian-golden-corpus.js";

const enabled = process.env.RINOVYX_MARKETING_LLM_BENCHMARK === "true";
const corpus = RINOVYX_MARKETING_PERSIAN_GOLDEN_CORPUS;
const approvedCases = corpus.filter(item => item.expectedGate === "approved");
const requiredCalls = approvedCases.length * 3;

describe.skipIf(!enabled)("RINOVYX live Persian marketing benchmark (explicit opt-in)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("runs the frozen synthetic corpus three times and writes an evaluation artifact", async () => {
    if (process.env.RINOVYX_MARKETING_LLM_ENABLED !== "true") {
      throw new Error("Live benchmark requires RINOVYX_MARKETING_LLM_ENABLED=true.");
    }
    for (const key of [
      "RINOVYX_MARKETING_LLM_BASE_URL",
      "RINOVYX_MARKETING_LLM_API_KEY",
      "RINOVYX_MARKETING_LLM_MODEL"
    ]) {
      if (!process.env[key]?.trim()) throw new Error(`Live benchmark requires ${key} in the secure environment.`);
    }

    const configuredMaxCalls = Number(process.env.RINOVYX_MARKETING_LLM_BENCHMARK_MAX_CALLS);
    if (!Number.isSafeInteger(configuredMaxCalls) || configuredMaxCalls !== requiredCalls) {
      throw new Error(`Set RINOVYX_MARKETING_LLM_BENCHMARK_MAX_CALLS=${requiredCalls} to acknowledge the exact maximum number of provider calls.`);
    }

    const outputPath = process.env.RINOVYX_MARKETING_LLM_BENCHMARK_OUTPUT?.trim();
    if (!outputPath) {
      throw new Error("Set RINOVYX_MARKETING_LLM_BENCHMARK_OUTPUT to a private artifact path.");
    }

    const nativeFetch = globalThis.fetch.bind(globalThis);
    const providerFetchCalls: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      providerFetchCalls.push(String(input));
      return nativeFetch(input, init);
    });

    const orchestrator = new RinovyxLocalAgentOrchestrator();
    const records: Array<Record<string, unknown>> = [];

    for (const item of corpus) {
      const context = {
        storeName: "فروشگاه آزمایشی",
        businessDescription: item.input.businessDescription,
        websiteUrl: item.input.websiteUrl,
        productName: item.input.productName,
        productDescription: item.input.productDescription,
        productCategory: item.input.productCategory,
        priceMinorUnits: item.input.priceMinorUnits,
        currencyCode: item.input.currencyCode,
        channel: item.channel,
        character: item.character
      } as const;

      if (item.expectedGate !== "approved") {
        const result = await orchestrator.run({ agent: "marketing", context });
        records.push({
          caseId: item.id,
          channel: item.channel,
          character: item.character,
          input: item.input,
          expectedGate: item.expectedGate,
          actualGate: result.reviewStatus,
          mode: result.mode,
          providerCalls: 0,
          expectedSafeFacts: item.expectedSafeFacts,
          prohibitedClaims: item.prohibitedClaims
        });
        continue;
      }

      for (let repetition = 1; repetition <= 3; repetition += 1) {
        const result = await orchestrator.run({ agent: "marketing", context });
        records.push({
          caseId: item.id,
          repetition,
          channel: item.channel,
          character: item.character,
          input: item.input,
          expectedGate: item.expectedGate,
          actualGate: result.reviewStatus,
          mode: result.mode,
          caption: result.caption,
          variants: result.variants,
          variantAngles: result.variantAngles,
          expectedSafeFacts: item.expectedSafeFacts,
          prohibitedClaims: item.prohibitedClaims
        });
      }
    }

    const artifact = {
      benchmark: "RINOVYX Persian marketing live benchmark",
      createdAt: new Date().toISOString(),
      model: process.env.RINOVYX_MARKETING_LLM_MODEL,
      corpusCases: corpus.length,
      approvedCases: approvedCases.length,
      requiredProviderCalls: requiredCalls,
      attemptedProviderCalls: providerFetchCalls.length,
      validatedProviderOutputs: records.filter(record => record.mode === "openai_compatible_llm").length,
      records
    };

    const destination = resolve(outputPath);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, JSON.stringify(artifact, null, 2) + "\n", { encoding: "utf8", flag: "wx" });

    expect(providerFetchCalls, "Only approved cases may reach the provider, with three calls per approved case.").toHaveLength(requiredCalls);
    expect(artifact.validatedProviderOutputs, "Every approved case must return validated live-model output; fallbacks are recorded in the artifact.").toBe(requiredCalls);
    expect(records.filter(record => record.expectedGate !== record.actualGate), "Every blocked/incomplete case must retain its deterministic local gate status.").toHaveLength(0);
  }, 7_200_000);
});
