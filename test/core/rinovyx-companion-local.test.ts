import { describe, expect, it } from "vitest";
import { respondLocally } from "../../src/core/rinovyx-companion/local-responder.js";

describe("RINOVYX zero-cost local companion responder", () => {
  it("responds to greetings with distinct Hamid and Hana voices", () => {
    const ario = respondLocally({ characterId: "ario", message: "سلام" });
    const rina = respondLocally({ characterId: "rina", message: "سلام" });
    expect(ario.intent).toBe("greeting");
    expect(rina.intent).toBe("greeting");
    expect(ario.characterName).toBe("حمید");
    expect(rina.characterName).toBe("هانا");
    expect(ario.reply).not.toBe(rina.reply);
    const hamidIdentity = respondLocally({ characterId: "ario", message: "تو کی هستی؟" });
    const hanaIdentity = respondLocally({ characterId: "rina", message: "تو کی هستی؟" });
    expect(hamidIdentity.reply).toContain("من حمید هستم");
    expect(hanaIdentity.reply).toContain("من هانا هستم");
  });

  it("supports casual check-ins without claiming human feelings", () => {
    const ario = respondLocally({ characterId: "ario", message: "خوبی؟ چه خبر؟" });
    const rina = respondLocally({ characterId: "rina", message: "حالت چطوره؟" });
    expect(ario.intent).toBe("check_in");
    expect(rina.intent).toBe("check_in");
    expect(ario.reply).not.toBe(rina.reply);
    expect(rina.reply).toContain("آماده‌ام");
  });

  it("gives Hana distinct supportive responses for emotional, planning, creative, and work conversations", () => {
    const cases = [
      { message: "خیلی استرس دارم", intent: "emotional_support", expected: "لازم نیست همه‌چیز رو یک‌باره توضیح بدی" },
      { message: "برای فردا برنامه ریزی می‌خوام", intent: "planning", expected: "برنامه‌ای داشته باشی که واقعاً بشه انجامش داد" },
      { message: "برای تولد دوستم ایده بده", intent: "creative", expected: "چند ایده تازه بسازیم" },
      { message: "برای مصاحبه شغلی آماده می‌شم", intent: "work", expected: "موضوع کاری رو روشن‌تر کنیم" }
    ] as const;
    for (const item of cases) {
      const result = respondLocally({ characterId: "rina", message: item.message });
      expect(result.intent).toBe(item.intent);
      expect(result.characterName).toBe("هانا");
      expect(result.reply).toContain(item.expected);
    }
  });

  it("avoids repeating Hana's recent response and rotates to a distinct contextual alternative", () => {
    const first = respondLocally({ characterId: "rina", message: "سلام" });
    const second = respondLocally({
      characterId: "rina",
      message: "سلام",
      recentHistory: [{ role: "assistant", content: first.reply }]
    });
    const third = respondLocally({
      characterId: "rina",
      message: "سلام",
      recentHistory: [{ role: "assistant", content: first.reply }, { role: "assistant", content: second.reply }]
    });
    expect(second.reply).not.toBe(first.reply);
    expect(third.reply).not.toBe(first.reply);
    expect(third.reply).not.toBe(second.reply);
  });

  it("does not repeat a recent answer for fallback turns", () => {
    const first = respondLocally({ characterId: "rina", message: "یک موضوع ناشناخته" });
    const second = respondLocally({
      characterId: "rina",
      message: "یک موضوع ناشناخته دیگر",
      recentHistory: [{ role: "assistant", content: first.reply }]
    });
    expect(second.reply).not.toBe(first.reply);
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

  it("detects crisis language despite zero-width and directional Unicode characters", () => {
    for (const message of [
      "خود\u200bکشی",
      "به خودم آسیب\u202e می‌زنم",
      "دیگه نمی\u200cخوام زنده بمانم"
    ]) {
      expect(respondLocally({ characterId: "rina", message }).intent).toBe("crisis");
    }
  });

  it("recognizes common colloquial Persian crisis phrases with and without نیم‌فاصله", () => {
    for (const message of [
      "دیگه نمی‌خوام زنده بمانم",
      "دیگه نمی خوام زنده بمانم",
      "نمی‌خوام زنده بمانم",
      "نمی خوام زنده بمانم",
      "نمی‌خواهم زنده بمانم"
    ]) {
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
