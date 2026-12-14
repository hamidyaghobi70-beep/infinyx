import type { RinovyxMarketingProductContext } from "./rinovyx-marketing-agent.js";

export interface RinovyxMarketingLanguageOutput {
  readonly caption: string;
  readonly variants: readonly [string, string, string];
  readonly variantAngles: readonly [string, string, string];
  readonly callToAction: string;
}

const MAX_OUTPUT_CHARS = 12_000;
const UNSAFE_OUTPUT = /(?:https?:\/\/|www\.|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\+?98|0098|0)?[\s().-]*9[\s().-]*[0-9۰-۹٠-٩]{9}|درمان قطعی|تضمین صددرصد|صددرصد تضمین|معجزه درمانی)/iu;

function readConfig(): { endpoint: string; apiKey: string; model: string; timeoutMs: number } | null {
  const apiKey = process.env.RINOVYX_MARKETING_LLM_API_KEY?.trim();
  const model = process.env.RINOVYX_MARKETING_LLM_MODEL?.trim();
  const baseUrl = process.env.RINOVYX_MARKETING_LLM_BASE_URL?.trim();
  if (!apiKey || !model || !baseUrl) return null;
  let parsed: URL;
  try { parsed = new URL(baseUrl); } catch { return null; }
  if (parsed.protocol !== "https:" && parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") return null;
  const endpoint = parsed.pathname.replace(/\/$/u, "").endsWith("/chat/completions")
    ? parsed.toString()
    : new URL(parsed.pathname.replace(/\/$/u, "") + "/chat/completions", parsed.origin).toString();
  const timeout = Number(process.env.RINOVYX_MARKETING_LLM_TIMEOUT_MS ?? "12000");
  return { endpoint, apiKey, model, timeoutMs: Number.isFinite(timeout) ? Math.min(30_000, Math.max(2_000, timeout)) : 12_000 };
}

function parseOutput(value: unknown): RinovyxMarketingLanguageOutput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const caption = typeof record.caption === "string" ? record.caption.trim() : "";
  const variants = record.variants;
  const angles = record.variantAngles;
  const callToAction = typeof record.callToAction === "string" ? record.callToAction.trim() : "";
  if (!caption || caption.length > 3_000 || !caption.startsWith("سلام دوست عزیزم") || caption.includes("RINOVYX") || !callToAction || callToAction.length > 600 ||
      !Array.isArray(variants) || variants.length !== 3 ||
      !variants.every(item => typeof item === "string" && item.trim().length > 0 && item.length <= 1_500) ||
      !Array.isArray(angles) || angles.length !== 3 ||
      !angles.every(item => typeof item === "string" && item.trim().length > 0 && item.length <= 100)) return null;
  const allText = [caption, callToAction, ...variants].join("\n");
  if (allText.length > MAX_OUTPUT_CHARS || UNSAFE_OUTPUT.test(allText) ||
      !variants.every(item => (item as string).trim().startsWith("سلام دوست عزیزم")) ||
      variants.some(item => (item as string).includes("RINOVYX"))) return null;
  return {
    caption,
    variants: variants.map(item => (item as string).trim()) as unknown as readonly [string, string, string],
    variantAngles: angles.map(item => (item as string).trim()) as unknown as readonly [string, string, string],
    callToAction
  };
}

/**
 * Optional OpenAI-compatible Chat Completions adapter.
 * No provider is contacted unless all three environment variables are configured.
 * Seller data is minimized to product/store marketing facts; no customer or financial records are sent.
 */
export async function generateRinovyxMarketingLanguage(
  context: RinovyxMarketingProductContext
): Promise<RinovyxMarketingLanguageOutput | null> {
  const config = readConfig();
  if (!config) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const response = await fetch(config.endpoint, {
      method: "POST",
      redirect: "error",
      headers: {
        authorization: "Bearer " + config.apiKey,
        "content-type": "application/json"
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: config.model,
        temperature: 0.4,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content: [
              "You are the RINOVYX Smart Marketing Agent for Iranian small online sellers.",
              "Write natural Persian marketing copy. Every caption must begin exactly with «سلام دوست عزیزم».",
              "Never include the RINOVYX product/brand name in the caption body.",
              "Use only facts explicitly present in the supplied product context. Never invent quality, origin, certification, health, performance, scarcity, discounts or customer reviews.",
              "Do not make medical, guaranteed-result, authenticity or absolute claims. Do not output phone numbers, social handles, email addresses or external URLs.",
              "Do not invent prices or URLs. The callToAction field must be a short plain-Persian instruction without any link or contact detail.",
              "Return only a JSON object with caption, variants (exactly 3 strings), variantAngles (exactly 3 short strings), and callToAction."
            ].join(" ")
          },
          {
            role: "user",
            content: JSON.stringify({
              storeName: context.storeName,
              businessDescription: context.businessDescription,
              productName: context.productName,
              productDescription: context.productDescription,
              productCategory: context.productCategory,
              channel: context.channel,
              character: context.character === "ario" ? "حمید" : "هانا"
            })
          }
        ]
      })
    });
    if (!response.ok) return null;
    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object") return null;
    const choices = (payload as { choices?: unknown }).choices;
    if (!Array.isArray(choices) || !choices[0] || typeof choices[0] !== "object") return null;
    const message = (choices[0] as { message?: { content?: unknown } }).message;
    if (typeof message?.content !== "string" || message.content.length > MAX_OUTPUT_CHARS) return null;
    let decoded: unknown;
    try { decoded = JSON.parse(message.content); } catch { return null; }
    return parseOutput(decoded);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
