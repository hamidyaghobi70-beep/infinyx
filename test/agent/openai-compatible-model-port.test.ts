import { describe, expect, it } from "vitest";
import {
  createConfiguredMarketingModelPort,
  OpenAiCompatibleModelPort
} from "../../src/agent/openai-compatible-model-port.js";

describe("OpenAI-compatible marketing model transport", () => {
  it("stays disabled unless explicit server-side opt-in is enabled", () => {
    expect(createConfiguredMarketingModelPort({})).toBeUndefined();
    expect(createConfiguredMarketingModelPort({
      RINOVYX_MARKETING_MODEL_URL: "https://provider.example/v1/chat/completions",
      RINOVYX_MARKETING_MODEL_NAME: "model-a",
      RINOVYX_MARKETING_MODEL_API_KEY: "secret"
    })).toBeUndefined();
  });

  it("requires complete configuration after explicit opt-in", () => {
    expect(() => createConfiguredMarketingModelPort({
      RINOVYX_MARKETING_MODEL_ENABLED: "true"
    })).toThrow("RINOVYX marketing model configuration is incomplete.");
  });

  it("constructs only with a valid HTTPS endpoint and credentials", () => {
    expect(createConfiguredMarketingModelPort({
      RINOVYX_MARKETING_MODEL_ENABLED: "true",
      RINOVYX_MARKETING_MODEL_URL: "https://provider.example/v1/chat/completions",
      RINOVYX_MARKETING_MODEL_NAME: "model-a",
      RINOVYX_MARKETING_MODEL_API_KEY: "secret"
    })).toBeInstanceOf(OpenAiCompatibleModelPort);
    expect(() => new OpenAiCompatibleModelPort({
      endpoint: "http://provider.example/v1/chat/completions",
      model: "model-a",
      apiKey: "secret"
    })).toThrow("The model endpoint must be a valid HTTPS URL.");
  });

  it("does not accept credentials embedded in an endpoint URL", () => {
    expect(() => new OpenAiCompatibleModelPort({
      endpoint: "https://user:pass@provider.example/v1/chat/completions",
      model: "model-a",
      apiKey: "secret"
    })).toThrow("The model provider configuration is invalid.");
  });
});
