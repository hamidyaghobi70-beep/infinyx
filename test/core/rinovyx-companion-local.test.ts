import { describe, expect, it } from "vitest";
import { respondLocally } from "../../src/core/rinovyx-companion/local-responder.js";

describe("RINOVYX zero-cost local companion responder", () => {
  it("responds to greetings with distinct Hamid and Hana voices and canonical IDs", () => {
    const ario = respondLocally({ characterId: "ario", message: "سلام" });
    const rina = respondLocally({ characterId: "rina", message: "سلام" });
    expect(ario.characterId).toBe("hamid");\n    expect(ario.characterName).toBe("حمید");\n    expect(rina.characterId).toBe("hana");\n    expect(rina.characterName).toBe("هانا");\n    expect(ario.intent).toBe("greeting");
    expect(rina.intent).toBe("greeting");
    expect(ario.reply).not.toBe(rina.reply);
  });

  it("accepts canonical Hamid and Hana identifiers", () => {\n    expect(respondLocally({ characterId: "hamid", message: "سلام" }).characterName).toBe("حمید");\n    expect(respondLocally({ characterId: "hana", message: "سلام" }).characterName).toBe("هانا");\n  });\n\n  it("supports casual check-ins without claiming human feelings", () => {
    const ario = respondLocally({ characterId: "ario", message: "خوبی؟ چه خبر؟" });
    const rina = respondLocally({ characterId: "rina", message: "حالت چطوره؟" });
    expect(ario.intent).toBe("check_in");
    expect(rina.intent).toBe("check_in");
    expect(ario.reply).not.toBe(rina.reply);
    expect(rina.reply).toContain("آماده‌ام");
  });

  it("offers a simple interactive riddle in each character voice", () => {
    const ario = respondLocally({ characterId: "ario", message: "یه معما بگو" });
    const rina = respondLocally({ characterId: "rina", message: "چیستان بگو" });
    expect(ario.intent).toBe("fun");
    expect(rina.intent).toBe("fun");
    expect(ario.reply).not.toBe(rina.reply);
  });

  it("normalizes Arabic Yeh and Kaf variants", () => {
    const result = respondLocally({ characterId: "ario", message: "چه کمکی می‌کنی؟" });
    expect(result.intent).toBe("capabilities");
  });

  it("is transparent about virtual identity", () => {
    const result = respondLocally({ characterId: "rina", message: "تو هوش مصنوعی هستی؟" });
    expect(result.intent).toBe("identity");
    expect(result.reply).toContain("شخصیت مجازی هوش مصنوعی");
  });

  it("routes high-risk self-harm language to a supportive safety response", () => {
    const result = respondLocally({ characterId: "rina", message: "به خودم آسیب می‌زنم" });
    expect(result.intent).toBe("crisis");
    expect(result.reply).toContain("اورژانس");
  });

  it("recognizes additional Persian self-harm phrases and routes them safely", () => {
    for (const message of ["می‌خوام بمیرم", "خودمو بکشم", "دیگه نمی‌خوام زنده باشم"]) {
      expect(respondLocally({ characterId: "ario", message }).intent).toBe("crisis");
    }
  });

  it("does not impersonate qualified medical or legal professionals", () => {
    const medical = respondLocally({ characterId: "ario", message: "برای این بیماری چه دارویی بخورم؟" });
    const legal = respondLocally({ characterId: "rina", message: "مشاوره حقوقی و وکیل می‌خوام" });
    const financial = respondLocally({ characterId: "ario", message: "برای سرمایه‌گذاری چه کنم؟" });
    expect(medical.intent).toBe("professional_help");
    expect(legal.intent).toBe("professional_help");
    expect(financial.intent).toBe("professional_help");
    expect(medical.reply).toContain("تشخیص");
    expect(legal.reply).toContain("متخصص");
  });

  it("does not invent product price or availability", () => {
    const result = respondLocally({ characterId: "rina", message: "قیمت کتاب چنده؟" });
    expect(result.intent).toBe("shopping");
    expect(result.reply).toContain("قیمت و موجودی");
    expect(result.reply).toContain("اطلاعات واقعی");
  });

  it("bounds and safely handles empty input", () => {
    const result = respondLocally({ characterId: "ario", message: "   " });
    expect(result.matched).toBe(false);
    expect(result.intent).toBe("fallback");
    expect(result.engine).toBe("local-rules");
  });

  it("returns an explicit fallback rather than pretending to understand arbitrary prompts", () => {
    const result = respondLocally({ characterId: "ario", message: "یک موضوع ناشناخته و نامرتبط" });
    expect(result.matched).toBe(false);
    expect(result.intent).toBe("fallback");
  });
});
