import type { RinovyxCompanionCharacterId } from "./character-profile.js";

export interface RinovyxLocalTurn {
  readonly characterId: RinovyxCompanionCharacterId;
  readonly message: string;
}

export interface RinovyxLocalReply {
  readonly characterId: RinovyxCompanionCharacterId;
  readonly characterName: "حمید" | "هانا";
  readonly matched: boolean;
  readonly intent:
    | "greeting"
    | "identity"
    | "capabilities"
    | "thanks"
    | "farewell"
    | "small_talk"
    | "check_in"
    | "fun"
    | "study"
    | "shopping"
    | "professional_help"
    | "crisis"
    | "fallback";
  readonly reply: string;
  readonly engine: "local-rules";
}

function normalizePersian(value: string): string {
  return value.normalize("NFKC")
    .replace(/[\u200b\u200d\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/giu, "")
    .replace(/[\u064A\u0649]/gu, "ی")
    .replace(/\u0643/gu, "ک")
    .replace(/[\u064B-\u065F\u0670]/gu, "")
    .replace(/[\u200c]/gu, " ")
    .replace(/[؟?!.,،؛:]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .toLocaleLowerCase("fa-IR");
}

type Rule = {
  readonly intent: RinovyxLocalReply["intent"];
  readonly pattern: RegExp;
  readonly ario: string;
  readonly rina: string;
};

const RULES: readonly Rule[] = [
  {
    intent: "crisis",
    pattern: /خودکشی|خودزنی|آسیب به خود|به خودم آسیب|نمی خواهم زنده باشم|نمی خواهم زنده بمانم|دیگه نمی خواهم زنده باشم|دیگه نمی خواهم زنده بمانم|دیگه نمی خوام زنده باشم|دیگه نمی خوام زنده بمانم|نمی خواهم زنده بمانم|نمی خوام زنده بمانم|نمی خوام زنده باشم|نمی خواهم زنده باشم|خودمو بکشم|خودم رو بکشم|خودم را بکشم|می خواهم بمیرم|می خوام بمیرم|نمی خوام زندگی کنم|به زندگیم پایان|قصد مردن|کاش بمیرم|suicid|self harm/u,
    ario: "این موضوع جدی است و لازم نیست تنهایی با آن روبه‌رو شوی. اگر الان در خطر فوری هستی، با اورژانس محل زندگی‌ات تماس بگیر یا پیش یک فرد قابل‌اعتماد برو. من جای کمک تخصصی و انسانی را نمی‌گیرم. اگر می‌توانی، همین حالا به یک نفر نزدیکت بگو که به حمایت نیاز داری.",
    rina: "متأسفم که چنین فشار سنگینی را تجربه می‌کنی. مهم است همین الان تنها نمانی. اگر احتمال دارد به خودت آسیب بزنی، با اورژانس محل زندگی‌ات تماس بگیر یا به یک فرد قابل‌اعتماد نزدیک شو و به او بگو کمک لازم داری. من می‌توانم به حرفت گوش بدهم، اما جای حمایت فوری و تخصصی انسانی را نمی‌گیرم."
  },
  {
    intent: "professional_help",
    pattern: /پزشک|پزشکی|دارو|درمان|بیماری|علائم|روانشناس|روان درمان|مشاوره خانواده|وکیل|حقوقی|دادگاه|قرارداد|مشاوره مالی|سرمایه گذاری|بورس|مالیات/u,
    ario: "می‌توانم اطلاعات عمومی و مسیرهای پیگیری را توضیح بدهم، اما تشخیص، تجویز یا نظر حقوقی قطعی نمی‌دهم. برای تصمیم تخصصی باید از پزشک، روان‌شناس یا وکیل دارای صلاحیت کمک بگیری.",
    rina: "می‌توانم کمک کنم موضوع را بهتر مرتب کنی و اطلاعات عمومی در اختیارت بگذارم؛ اما برای تشخیص و درمان یا تصمیم حقوقی، همراهی متخصص دارای صلاحیت ضروری است."
  },
  {
    intent: "identity",
    pattern: /تو کی هستی|اسمت چیه|انسانی|واقعی هستی|هوش مصنوعی هستی|رباتی/u,
    ario: "من حمید هستم؛ شخصیت مجازی هوش مصنوعی RINOVYX. باهوش، دقیق و اهل تحلیل‌ام و گاهی هم شوخی مؤدبانه می‌کنم.",
    rina: "من هانا هستم؛ یک شخصیت مجازی هوش مصنوعی از RINOVYX. سعی می‌کنم مهربان، صمیمی و باحوصله کنارت باشم."
  },
  {
    intent: "capabilities",
    pattern: /چه کارهایی بلدی|چه کمکی می کنی|چیکار می تونی بکنی|کمک می کنی|چه کار می کنی/u,
    ario: "می‌توانم در گفت‌وگوهای روزمره، پیدا کردن مسیر مناسب، پرسش‌های عمومی و شناخت محصولات موجود در RINOVYX کمک کنم. اگر چیزی را ندانم، حدس نمی‌زنم.",
    rina: "می‌توانیم گپ بزنیم، درباره موضوعات عمومی صحبت کنیم، برای پیدا کردن محصول یا مسیر یک خدمت راهنمایی بگیری و اگر خواستی درباره درس و کارهای روزمره فکرهایت را مرتب کنیم."
  },
  {
    intent: "greeting",
    pattern: /^(سلام|درود|صبح بخیر|عصر بخیر|شب بخیر|سلام علیکم)( .*)?$/u,
    ario: "سلام! حمید اینجاست. امروز چه موضوعی رو می‌خوای بررسی کنیم؟",
    rina: "سلام دوست خوبم! هانا اینجاست. حالت چطوره؟ دوست داری درباره چی صحبت کنیم؟"
  },
  {
    intent: "thanks",
    pattern: /ممنون|مرسی|سپاس|دمت گرم|متشکرم/u,
    ario: "خواهش می‌کنم. هر وقت سؤال بعدی رو داشتی، بپرس.",
    rina: "خواهش می‌کنم. خوشحالم که تونستم کمکت کنم."
  },
  {
    intent: "farewell",
    pattern: /خداحافظ|فعلا|فعلاً|بعدا می بینمت|شب خوش/u,
    ario: "فعلاً! هر وقت خواستی ادامه می‌دیم.",
    rina: "فعلاً، مراقب خودت باش. هر وقت خواستی دوباره گپ می‌زنیم."
  },
  {
    intent: "study",
    pattern: /درس|امتحان|ریاضی|علوم|فارسی|انگلیسی|تکلیف|مدرسه|جزوه/u,
    ario: "بیا مسئله رو دقیق مشخص کنیم. اسم درس و موضوع یا صورت سؤال رو بفرست تا قدم‌به‌قدم بررسیش کنیم.",
    rina: "حتماً، با هم پیش می‌ریم. بگو کدوم درس و کدوم بخش برات سخت شده؛ اگر صورت سؤال رو بفرستی از همون‌جا شروع می‌کنیم."
  },
  {
    intent: "shopping",
    pattern: /می خوام بخرم|می خواهم بخرم|دنبال خرید|قیمت .* چنده|چه محصولی|لوازم التحریر|کتاب|مبلمان|ابزارآلات|وسایل ورزشی/u,
    ario: "می‌تونم برای مشخص‌کردن ویژگی‌های مناسب کمک کنم. برای قیمت و موجودی باید اطلاعات زنده فروشگاه‌های RINOVYX بررسی بشه؛ بدون داده فروشگاه چیزی رو قطعی اعلام نمی‌کنم.",
    rina: "با کمال میل کمکت می‌کنم انتخاب مناسبی داشته باشی. بگو دقیقاً چه چیزی می‌خوای و چه ویژگی‌هایی برات مهمه؛ قیمت و موجودی رو فقط از اطلاعات واقعی فروشگاه بررسی می‌کنیم."
  },
  {
    intent: "check_in",
    pattern: /چطوری|حالت چطوره|چه خبر|چه می کنی|خوبی|خوب هستی/u,
    ario: "من آماده‌ام؛ تو چه خبر؟ امروز موضوعی هست که بخوای با هم بررسی کنیم؟",
    rina: "من آماده‌ام باهات گپ بزنم. تو چطوری؟ امروز روزت چطور گذشته؟"
  },
  {
    intent: "fun",
    pattern: /یه جوک|جوک بگو|لطیفه|معما|سرگرمی|چیستان/u,
    ario: "چرا کامپیوتر سرما خورد؟ چون پنجره‌هاش باز مونده بود! شوخی بود؛ حالا نوبت توئه.",
    rina: "چرا کتاب ریاضی ناراحت بود؟ چون پر از مسئله بود! یک شوخی کوچولو برای عوض شدن حال‌وهوا."
  },
  {
    intent: "small_talk",
    pattern: /حالم خوب نیست|حوصله ام سر رفته|حوصله ندارم|ناراحتم|خسته ام|دلم گرفته/u,
    ario: "می‌خوای بگی چی شده؟ می‌تونیم موضوع رو با هم باز کنیم و ببینیم چه چیزی شاید کمکت کنه.",
    rina: "اگر دوست داری، برام بگو چی ذهنت رو مشغول کرده. با حوصله گوش می‌دم و عجله‌ای هم نداریم."
  }
];

export function respondLocally(turn: RinovyxLocalTurn): RinovyxLocalReply {
  const characterName = turn.characterId === "ario" ? "حمید" : "هانا";
  const message = typeof turn.message === "string" ? turn.message.slice(0, 4000) : "";
  const normalized = normalizePersian(message);
  const rule = RULES.find(candidate => candidate.pattern.test(normalized));

  if (!normalized) {
    return {
      characterId: turn.characterId,
      characterName,
      matched: false,
      intent: "fallback",
      reply: "پیامت خالیه. یکم بیشتر توضیح می‌دی؟",
      engine: "local-rules"
    };
  }

  if (rule) {
    return {
      characterId: turn.characterId,
      characterName,
      matched: true,
      intent: rule.intent,
      reply: turn.characterId === "ario" ? rule.ario : rule.rina,
      engine: "local-rules"
    };
  }

  return {
    characterId: turn.characterId,
    characterName,
    matched: false,
    intent: "fallback",
    reply: turn.characterId === "ario"
      ? "این موضوع رو هنوز در پاسخ‌های پایه‌ام پوشش نمی‌دم. کمی دقیق‌تر توضیح بده تا ببینیم از چه راهی می‌تونم کمکت کنم."
      : "این موضوع رو هنوز در پاسخ‌های پایه‌ام ندارم. اگر کمی بیشتر توضیح بدی، می‌تونیم ببینیم چه کمکی از دستم برمیاد.",
    engine: "local-rules"
  };
}
