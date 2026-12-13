import { describe, expect, it } from "vitest";
import { respondLocally } from "../../src/core/rinovyx-companion/local-responder.js";

describe("RINOVYX zero-cost local companion responder", () => {
  it("responds to greetings with distinct Ario and Rina voices", () => {
    const ario = respondLocally({ characterId: "ario", message: "سلام" });
    const rina = respondLocally({ characterId: "rina", message: "سلام" });
    expect(ario.intent).toBe("greeting");
    expect(rina.intent).toBe("greeting");
    expect(ario.reply).not.toBe(rina.reply);
  });

  it("supports casual check-ins without claiming human feelings", () => {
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

  it("responds to everyday family topics", () => {
    const result = respondLocally({ characterId: "rina", message: "مامانم برای خونه یه چیزی لازم داره" });
    expect(result.intent).toBe("family");
    expect(result.reply).toContain("عزیزانت");
  });

  it("responds to work, hobbies, food and planning topics", () => {
    expect(respondLocally({ characterId: "ario", message: "در محل کار با همکارم مشکل دارم" }).intent).toBe("work");
    expect(respondLocally({ characterId: "rina", message: "چه فیلمی ببینم؟" }).intent).toBe("hobbies");
    expect(respondLocally({ characterId: "rina", message: "برای شام چی درست کنم؟" }).intent).toBe("food");
    expect(respondLocally({ characterId: "ario", message: "برای فردا برنامه می‌خوام" }).intent).toBe("planning");
  });

  it("bounds and safely handles empty input", () => {
    const result = respondLocally({ characterId: "ario", message: "   " });
    expect(result.matched).toBe(false);
    expect(result.intent).toBe("fallback");
    expect(result.engine).toBe("local-rules");
  });

  it("keeps an unknown topic conversational instead of rejecting it as out of scope", () => {
    const ario = respondLocally({ characterId: "ario", message: "امروز یک اتفاق عجیب برام افتاد" });
    const rina = respondLocally({ characterId: "rina", message: "امروز یک اتفاق عجیب برام افتاد" });
    expect(ario.intent).toBe("fallback");
    expect(rina.intent).toBe("fallback");
    expect(ario.reply).not.toContain("حیطه من نیست");
    expect(rina.reply).not.toContain("حیطه من نیست");
    expect(ario.reply).not.toBe(rina.reply);
  });
});
