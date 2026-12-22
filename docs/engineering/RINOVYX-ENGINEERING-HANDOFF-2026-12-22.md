# بسته تحویل مهندسی RINOVYX V1

**شناسه سند:** RINOVYX-ENGINEERING-HANDOFF-2026-12-22  
**تاریخ snapshot:** 2026-12-22  
**مخزن یگانه:** `hamidyaghobi70-beep/infinyx`  
**محصول:** RINOVYX (املای رسمی؛ نه RENOVYX)  
**شاخه مرجع این سند:** `main`  
**SHA دقیق مبنا:** `3f22c5d04c765bb25bc2022ca0d6a71af4d10971`  
**وضعیت:** بسته تحویل برای ارزیابی و شروع کار مهندس؛ نه تأیید انتشار یا آمادگی عملیاتی.

> این سند نقطه شروع واحد برای مهندس جدید است. وضعیت کد را از وضعیت محصول، تصمیم‌های بنیان‌گذار، تست‌ها و مجوز انتشار جدا می‌کند. هیچ‌یک از موارد «موجود در کد» به معنی «آماده تولید» نیست.

---

## 1. هدف و محدوده مأموریت

هدف RINOVYX V1 اجرای پایلوت «مسیر ۱۰ فروشگاه» با کسب‌وکارهای خانگی، کوچک و آنلاین است. محصول باید فروشگاه و پنل فروشنده، بازارچه عمومی، سفارش، انتساب، بیعانه/کمیسیون، تحویل، اعتراض و ابزارهای کمکی را در یک تجربه فارسی و قابل اتکا به هم متصل کند.

**هدف مهندس در شروع کار، بازنویسی پروژه نیست.** ابتدا باید یک baseline قابل بازتولید بسازد، وضعیت واقعی هر جریان را روی SHA مشخص ثابت کند، مسیرهای موازی را تعیین تکلیف کند و فقط پس از اثبات gap، اصلاح حداقلی انجام دهد.

این بسته فقط در مخزن رسمی قرار می‌گیرد. ساخت مخزن دوم یا انتقال پروژه مجاز نیست.

## 2. ترتیب اعتبار منابع

در صورت تعارض، مهندس باید از این ترتیب استفاده کند:

1. تصمیم‌های جدیدتر و صریح بنیان‌گذار که در سند canonical ثبت شده‌اند.
2. مدل جاری محصول/مالی مصوب.
3. قراردادهای فنی جاری و Issueهای canonical که مالکیت هر قابلیت را مشخص می‌کنند.
4. کد و تست‌های دقیقاً pin شده به SHA بررسی‌شده.
5. اسناد قدیمی، trackerهای تاریخی و PRهای بسته/منسوخ.

منابع اصلی در `main`:

- `docs/audits/RINOVYX-V1-CANONICAL-DECISION-REGISTER-AND-ENGINEERING-AUDIT-2026-12-20.md`
- `docs/product/RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md`
- `docs/product/rinovyx-v1-three-assistants-contract.md`
- `docs/architecture/RINOVYX-V1-COMMISSION-REVENUE-RECONCILIATION-CONTRACT.md`
- `docs/rinovyx/RINOVYX-MASTER-REQUIREMENTS-AND-DECISIONS.md`
- `docs/architecture/overview.md`
- `docs/architecture/module-boundaries.md`
- `docs/security/security-baseline.md`
- `README.md`

سند تاریخی `docs/audits/RINOVYX-V1-INTEGRATED-EXECUTION-TRACKER.md` صراحتاً tracker قدیمی است و نباید مرجع وضعیت امروز تلقی شود.

## 3. هویت و تصمیم‌های فعلی V1

موارد زیر طبق اسناد canonical موجود در `main` ثبت شده‌اند:

- برند و محصول: **RINOVYX**؛ شعار برند «آینده همینجاست» / “The Future Is Here”.
- مخاطب پایلوت: کسب‌وکارهای خانگی، کوچک، آنلاین و اینستاگرامی؛ داشتن مغازه فیزیکی شرط پذیرش نیست.
- پنل فروشنده، ساخت فروشگاه و حضور پایه در بازارچه رایگان؛ اشتراک اجباری در V1 وجود ندارد.
- رابط V1 فارسی و راست‌به‌چپ است.
- ظرفیت پایه کاتالوگ ۵۰ محصول؛ افزایش تا ۱۰۰ فقط با بررسی و تأیید. بیش از ۱۰۰ نیازمند بررسی جداگانه است.
- حداکثر اولیه ۵ تصویر برای هر محصول؛ حجم، فرمت، ابعاد، فشرده‌سازی، ذخیره‌سازی و پهنای باند باید جداگانه محدود شوند.
- دقیقاً ۸ دسته سطح‌بالا در V1 فعال‌اند: پوشاک/کیف/کفش، زیورآلات/اکسسوری، خانه/آشپزخانه/دکور، صنایع‌دستی/هنری، زیبایی/مراقبت شخصی، خوراکی/غذایی، کودک/اسباب‌بازی، کتاب/نوشت‌افزار.
- طبق README و decision register فعلی، کمیسیون ثابت ۷٪ برای همه دسته‌هاست؛ نرخ دسته‌ای یا نرخ توافقی در این مبنا وجود ندارد.
- بیعانه خریدار ۷٪ مبلغ مبنای کالا است. تا تأیید مستقل پرداخت، سفارش پرداخت‌شده محسوب نمی‌شود.
- بیعانه تا تکمیل موفق سفارش بدهی قابل‌استرداد پلتفرم است؛ پس از تکمیل موفق، بابت کمیسیون ۷٪ فروشنده منظور می‌شود. دریافت کمیسیون دوم از فروشنده برای همان سفارش مجاز نیست.
- ۹۳٪ باقیمانده مستقیماً بین خریدار و فروشنده پرداخت می‌شود و از حساب RINOVYX عبور نمی‌کند.
- مبنای کمیسیون snapshot مبلغ کالا است؛ هزینه ارسال و مالیات جداگانه خارج از مبنا هستند.
- اعلام تحویل فروشنده آغازگر مهلت ۲ ساعته تأیید/اعتراض خریدار است؛ اعلام فروشنده به‌تنهایی اثبات تحویل نیست. اعتراض به‌موقع باید settlement عادی را متوقف کند.
- حقوق قانونی انصراف، مرجوعی، ضمانت و حمایت مصرف‌کننده مستقل از مهلت عملیاتی ۲ ساعته باقی می‌مانند.
- **آخرین override بنیان‌گذار در PR #365، مورخ 2026-12-22:** فقط رینا، دستیار بازاریابی محصول، در V1 فعال است؛ دستیار خریدار و فروشنده به V2 موکول شده‌اند. سند سه‌دستیارِ موجود در main در این snapshot قدیمی و نیازمند supersede شدن است.
- پس از تأیید دستی بیعانه ۷٪، اطلاعات ضروری تماس/تحویل فقط بین دو طرف همان سفارش و به‌صورت order-scoped افشا می‌شود؛ پیش از تأیید، هیچ‌یک به اطلاعات خصوصی دیگری دسترسی ندارد. شهر فروشنده می‌تواند عمومی باشد؛ تلفن و نشانی دقیق عمومی نیست.
- فروشنده حداکثر ۷۲ ساعت از timestamp سروری تأیید بیعانه/نمایش سفارش برای تحویل کالا به خریدار فرصت دارد. تمدید فقط با توافق ثبت‌شده و تأیید هر دو طرف مجاز است. این مهلت با پنجره ۲ ساعته پس از اعلام تحویل متفاوت است.
- هیچ دستیار هوش مصنوعی مجاز به تأیید پرداخت، refund، تحویل موفق، درآمد یا تسویه نیست.
- انتشار خودکار شبکه‌های اجتماعی، پیام تبلیغاتی خودکار، تبلیغات پولی، موتور کامل SEO/جست‌وجو و انتساب قطعی view به خرید خارج از محدوده V1 هستند.

### تصمیم‌های متعارضی که باید قبل از فعال‌سازی تجاری نهایی شوند

- Issue #339 نشان می‌دهد متن فعلی checkout وعده تحویل ثابت ۷۲ ساعته و افشای شماره/نشانی فروشنده را نمایش می‌دهد؛ این موارد در canonical register به‌عنوان تصمیم نهایی ثبت نشده‌اند. تا تصمیم بنیان‌گذار و بازبینی حقوقی، هیچ‌کدام را سیاست قطعی تلقی نکنید.
- در سابقه گفتگو، درباره سقف ۷۲ ساعت تحویل نیز تصمیم مطرح شده است؛ این سابقه با وضعیت فعلی Issue #339 یکسان نیست. مهندس باید اختلاف را به مالک محصول ارجاع دهد و از انتخاب خودسرانه یکی از دو متن خودداری کند.
- پنجره انتساب ۳۰ روزه سیاست تجاری است؛ proof token با عمر ۳۰ دقیقه مکانیزم امنیتی جداگانه است. این دو نباید یکی فرض شوند. رفتار order-intent در Issue #340 نیازمند تطبیق است.
- مدل سه‌دستیار در اسناد جاری V1 مرجع است؛ اگر مالک محصول بعداً دامنه AI را به یک دستیار بازاریابی محدود کند، باید تصمیم جدید versioned ثبت شود؛ مهندس نباید از حافظه یا سند قدیمی حدس بزند.

## 4. معماری و baseline فنی

- معماری: Modular Monolith؛ ماژول‌ها سرویس مستقل و deploy جداگانه نیستند.
- Runtime: Node.js `>=22.12`، TypeScript strict، Express 5، Zod، Pino.
- Persistence: PostgreSQL برای جریان‌های دامنه/امنیت؛ migrationها forward-only هستند.
- آزمون: Vitest، Supertest، تست‌های PostgreSQL/RLS، تست process lifecycle و Browser E2E.
- واحد پول: محاسبات مالی با integer minor units و snapshot سمت سرور؛ نمایش IRR/toman باید با قرارداد روشن و آزمون‌شده انجام شود.
- وابستگی ماژول‌ها باید از contract عبور کند؛ منطق کسب‌وکار نباید داخل Core Engine عمومی قرار گیرد.
- هر تغییر در مالکیت ماژول، قرارداد عمومی، tenancy، persistence یا topology باید با ADR ثبت شود.

دستورات پایه محلی طبق `package.json`:

```bash
nvm use
npm ci
npm run typecheck
npm run build
npm test
npm run test:process
npm run test:postgres
```

`npm run test:postgres` به PostgreSQL test environment نیاز دارد. تست سبز فقط همان SHA و همان محیط را پوشش می‌دهد.

## 5. مرزهای امنیتی و عملیاتی

- tenant isolation باید در هر query/transaction و هر API اعمال شود؛ دسترسی مستقیم به داده tenant دیگر ممنوع است.
- داده هویتی، بانکی، نشانی خصوصی و شواهد refund نباید در storefront عمومی، log یا tenant دیگر ظاهر شوند.
- مالی باید append-only، idempotent و قابل ممیزی باشد؛ درخواست refund مساوی refund تکمیل‌شده نیست.
- هیچ کلید، OTP، credential، production connection string یا داده شخصی واقعی وارد Git نشود.
- AI output صرفاً advisory است؛ تمام عملیات حساس با کد قطعی، authorization و audit اجرا می‌شود.
- provider پولی/راه‌دور AI تا تکمیل reservation پایدار، reconciliation، quota، timeout، kill switch و approval لازم غیرفعال بماند.
- هیچ migration روی دیتابیس زنده، پرداخت واقعی، انتقال وجه، refund واقعی، merge، release یا deployment بدون مجوز صریح مالک انجام نشود.
- green CI، کد موجود یا بسته‌شدن Issue به‌تنهایی مجوز production نیست.

## 6. نقشه قابلیت‌ها و مالکیت کار

| حوزه | مرجع/مالکیت | وضعیت قابل اتکا | کار مهندس |
|---|---|---|---|
| هویت/ورود/tenant | security modules + auth composition | اجزای امنیتی و مسیرهای authenticated در repo وجود دارند؛ فعال‌بودن هر route در runtime باید اثبات شود | مسیر end-to-end و RLS را از entry point تا DB تست کند |
| فروشگاه/کاتالوگ/تصاویر | storefront، seller APIs، image engine | قابلیت‌ها در چند PR/ماژول توسعه یافته‌اند؛ محدودیت server-side و storage باید اثبات شود | یک journey واقعی seller را روی exact SHA اجرا کند |
| بازارچه/خریدار | public storefront و buyer APIs | مسیرهای عمومی و دستیار خریدار در کد/اسناد توصیف شده‌اند | privacy، public fields و order-intent را بررسی کند |
| سفارش/بیعانه | Issue #348 و PRهای stacked مرتبط؛ finance contract | checkout و دریافت پول واقعی طبق README غیرفعال است؛ مسیرهای ledger/verification/refund را با مرز دقیق بررسی کند | هیچ جدول/API موازی نسازد؛ existing flow را تکمیل کند |
| تحویل/۲ ساعت/settlement | Issue #338 | Issue اعلام می‌کند migrations 115–127 و worker و تست‌های PostgreSQL برای هسته workflow موجودند | فقط gap اثبات‌شده؛ legal/staging/recovery/security gates بازند |
| تماس/ارسال/هزینه ارسال | Issue #339 | تصمیم نهایی نیست | متن UI، API، قرارداد و consent را یکسان‌سازی کند، پس از تصمیم مالک |
| انتساب | Issue #340 | ۳۰ روز policy در برابر ۳۰ دقیقه token؛ order-intent behavior نیازمند تطبیق | policy و token TTL را جدا کند؛ missing proof را مطابق تصمیم مصوب مدیریت کند |
| کمیسیون/دفترکل/تسویه | finance contract + Issue #348 | primitives و تست‌ها موجودند؛ بانک/پرداخت واقعی/manual ops هنوز gate دارند | ledger reconciliation و refund linkage را بدون duplicate implementation بررسی کند |
| دستیارها | three-assistants contract | سه نقش مجزا؛ provider/usage/cost gate باز | tool allowlist، tenant context، quota و failure handling هر نقش را جدا تست کند |
| UI/برند | official logo standard و UI references | اسناد مرجع وجود دارند؛ تطبیق assetهای موجود با master باید اثبات شود | لوگو/تصویر مرجع را از نام فایل حدس نزند؛ از مالک تأیید بگیرد |

## 7. وضعیت GitHub و مسیرهای موازی در snapshot

### شاخه مرجع

- `main` در زمان snapshot روی SHA `3f22c5d04c765bb25bc2022ca0d6a71af4d10971` بود.
- این سند بر همین SHA ساخته می‌شود؛ پیش از هر تغییر کد، SHA جاری main را دوباره بخوانید.

### PRهای مهم

- **PR #365**: باز و Draft، شاخه `integration/rinovyx-v1-staged-finance-20261222`، head `c7ae32bec0873ddf7c9acf1ab5e3492224c72250`، ۹۸ فایل تغییرکرده، حدود ۶۲۷۴ insertion و ۷۹۷ deletion. این PR یک candidate بزرگ integration است، نه baseline پذیرفته‌شده. پس از همگام‌سازی main، مقایسه نشان می‌دهد شاخه ۳۱۹ commit جلو و صفر commit عقب است؛ ۱۳ فایل cleanup از main بدون هم‌پوشانی به‌صورت merge commit دووالدی وارد candidate شدند. پیش از پذیرش همچنان migrations 132–147، اسناد تصمیم و فایل‌های مشترک باید بررسی شوند.
- در runهای مشاهده‌شده برای head فوق، Browser E2E موفق بود؛ CI و Core Engine در حال انتظار بودند و برخی jobها از جمله macOS هنوز queued بودند. این وضعیت نباید به‌عنوان CI کامل سبز گزارش شود.
- **PR #337**: بسته شده و merged نیست؛ نباید به‌عنوان مسیر جاری یا کد واردشده به main معرفی شود.
- **بازبینی عمیق PR #365 در 2026-12-22:** ابتدا سه مورد در مقایسه با main قدیمی تعارض به نظر می‌رسیدند؛ اما خود candidate یک override صریح و جدیدتر بنیان‌گذار با تاریخ 2026-12-22 در بخش ۱۱ سند مدل جاری دارد: فقط رینا در V1، افشای order-scoped تماس پس از تأیید دستی بیعانه، و مهلت ۷۲ ساعته تحویل با امکان تمدید ثبت‌شده و تأیید هر دو طرف. بنابراین این سه مورد را نباید به‌عنوان تصمیم‌های ردشده گزارش کرد؛ مشکل واقعی این است که main و Issue #339 هنوز با override جدید همگام نشده‌اند. رجیستر canonical در همین candidate اکنون باید این override را به‌عنوان تصمیم جدیدتر ثبت کند. بخش‌های اجرایی باقی‌مانده: workflow تمدید دوطرفه و اعمال deadline جایگزین در worker و هر دو پنل، تکمیل پذیرش قرارداد فروشنده پس از احراز/OTP، تعیین هزینه ارسال و استاندارد شواهد تحویل، و بازبینی حقوقی/حسابداری. تا تکمیل این موارد، worker تخلف ۷۲ساعته و checkout عمومی نباید در production فعال شوند.
- **PRهای stacked #354، #355، #357 و #358:** اکنون بسته و merge نشده‌اند؛ تغییرات لازم آن‌ها در candidate #365 تجمیع شده‌اند. آن PRها را جداگانه merge نکنید و migrationهای مشترک را دوباره وارد نکنید. مالکیت و وابستگی‌های #356، #360، #361 و #362 نیز پیش از هر split باید با diff و ancestry بررسی شود.
- **CI روی head قبلی #365 (c7ae32b):** Browser E2E و بخش عمده CI موفق بود، اما این نتیجه به head جدید قابل تعمیم نیست. پس از ثبت override و ادغام امن تغییرات یک commit جدید main (۱۳ فایل بدون هم‌پوشانی)، head فعلی `e022388487ae6f334af8ebfd1e8c6af563846ed0` ایجاد شد؛ workflowهای exact-head آن تازه queued شده‌اند و نتیجه کامل هنوز وجود ندارد.
- PRهای متعدد Core/refactor در حالت Draft وجود دارند. وجود فایل مشترک به‌تنهایی duplicate بودن نیست؛ باید ownership و commit ancestry بررسی شود.

### قاعده تجمیع

1. ابتدا inventory همه PRهای باز و بسته، branch heads، base SHAs و workflowهای exact-head تهیه شود.
2. هر PR در یکی از دسته‌ها قرار گیرد: already in main، fully superseded، unique required work، duplicate/conflict، historical/abandoned.
3. برای هر قابلیت فقط یک owner PR/Issue تعیین شود.
4. migrationهای تکراری یا هم‌پوشان بدون بررسی dependency و schema history حذف نشوند.
5. تغییرات #365 با main و PRهای مرتبط file-by-file و commit-by-commit reconcile شوند.
6. هیچ force-push، حذف branch، close PR یا merge بدون بررسی دقیق و مجوز مالک انجام نشود.
7. هدف نهایی یک مسیر integration قابل فهم و یک PR اجرایی اصلی است؛ PR مستندسازی حاضر جایگزین integration code نیست.

## 8. گیت‌های پذیرش پیش از پایلوت

هیچ‌یک از موارد زیر را با وجود کد یا CI موفق، خودکار «تکمیل» اعلام نکنید:

- onboarding و احراز فروشنده، تأیید حساب تسویه و publication gate.
- buyer/seller authentication، consent، privacy و cross-tenant RLS.
- public storefront → product → order intent → deposit instructions → independent verification.
- versioned seller terms acceptance و ثبت audit.
- commission calculation از snapshot صحیح، ledger balancing و idempotency.
- seller delivery notice، دو ساعت، objection, hold, timeout, refund/reversal.
- manual refund execution، evidence privacy، operator permissions و bank reconciliation.
- attribution ۳۰ روزه و proof token ۳۰ دقیقه‌ای، replay safety و unknown provenance.
- سه assistant role isolation، prompt/tool injection tests، quotas و kill switch.
- فارسی/RTL، mobile/browser journeys و accessibility پایه.
- staging backup/restore، monitoring، incident response، secret handling و security review.
- legal/accounting acceptance برای custody/deposit/commission/refund و consumer remedies.

**Public checkout و live-money operation تا عبور از تمام گیت‌های بانکی، حقوقی، امنیتی، staging و founder approval خاموش می‌مانند.**

## 9. برنامه ۵ مرحله‌ای برای مهندس تحویل‌گیرنده

### مرحله A — تثبیت baseline
- clone از همین repo؛ checkout دقیق main SHA ثبت‌شده.
- نصب clean با `npm ci`.
- typecheck/build/unit/process tests.
- اجرای PostgreSQL tests در محیط ایزوله.
- ثبت دقیق command، زمان، environment، SHA و failureها.

### مرحله B — ممیزی معماری و runtime
- entry point و composition root را دنبال کند.
- مشخص کند کدام router واقعاً mount شده و کدام صرفاً factory/contract است.
- مسیر هر request را از HTTP تا authorization، domain service، transaction، migration و audit دنبال کند.
- diagram واقعی runtime و module dependency تولید کند؛ diagram آرمانی کافی نیست.

### مرحله C — ممیزی PRها و migrationها
- PR #365 و PRهای باز را با main مقایسه کند.
- duplicate logic، duplicate migration، stale docs و competing source-of-truth را با evidence فهرست کند.
- برای هر فایل owner و destination نهایی تعیین کند.
- هیچ قابلیت موجود را بدون proof حذف نکند.

### مرحله D — تکمیل gapهای V1
- اولویت: امنیت/tenant، seller onboarding/storefront، order/deposit/ledger/refund، delivery/objection، attribution، سه assistant، UX فارسی.
- هر کار باید issue واحد، acceptance criteria، tests و rollback/recovery notes داشته باشد.
- قابلیت‌های خارج از V1 را وارد نکند.

### مرحله E — پذیرش مستقل
- full CI روی exact final SHA.
- PostgreSQL/RLS و browser E2E.
- security review و legal/accounting review.
- private staging و backup/restore.
- سپس ارائه release recommendation به مالک؛ انتشار همچنان تصمیم جداگانه مالک است.

## 10. قالب گزارش مهندس

برای هر قابلیت فقط یکی از این وضعیت‌ها انتخاب شود:

- **IMPLEMENTED & WIRED** — کد و runtime path متصل و تست شده.
- **IMPLEMENTED, NOT WIRED** — کد وجود دارد اما در composition/runtime فعال نیست.
- **PARTIAL** — بخشی از جریان وجود دارد؛ gap دقیق ذکر شود.
- **DESIGN ONLY** — فقط سند/contract وجود دارد.
- **NOT FOUND** — پس از جست‌وجوی مستند پیدا نشده.
- **REQUIRES ENVIRONMENT EVIDENCE** — نیازمند staging/DB/provider/ops واقعی.

برای هر ادعا مسیر فایل، symbol/route، migration، تست و SHA را ذکر کند. از عبارت‌های مبهم «تقریباً آماده» و «همه‌چیز درست است» استفاده نشود.

---

## پیوندهای مستقیم

- مخزن: https://github.com/hamidyaghobi70-beep/infinyx
- main: https://github.com/hamidyaghobi70-beep/infinyx/tree/main
- PR integration candidate #365: https://github.com/hamidyaghobi70-beep/infinyx/pull/365
- Issue delivery/2-hour: https://github.com/hamidyaghobi70-beep/infinyx/issues/338
- Issue contact/shipping: https://github.com/hamidyaghobi70-beep/infinyx/issues/339
- Issue attribution: https://github.com/hamidyaghobi70-beep/infinyx/issues/340

**یادآوری نهایی:** این سند پروژه را از نظر تصمیم و تحویل مهندسی منسجم می‌کند؛ جایگزین code review، تست exact-head، تصمیم بنیان‌گذار یا تأیید حقوقی/بانکی نیست.
