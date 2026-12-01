# INFINYX — Testing Strategy & Quality Engineering Architecture R0.1

- شناسه: INFINYX-TESTING-ARCH-001
- نسخه: R0.1
- تاریخ: 2026-12-01
- وضعیت: DRAFT — CONCEPTUAL DESIGN
- منشأ: تدوین‌شده از تصمیم‌ها و طراحی‌های معماری ثبت‌شده در این پروژه
- تأکید: این سند اثبات اجرای تست یا وجود زیرساخت آزمون نیست.

## 1. هدف و اصول
تعریف چارچوب آزمون‌پذیری برای صحت عملکرد، امنیت، یکپارچگی مالی و بازیابی INFINYX. Build موفق به‌تنهایی معیار پذیرش نیست. هر نتیجه باید به Commit SHA، محیط، مجموعه آزمون و شواهد قابل بررسی متصل باشد. آزمون اجرا‌نشده موفق محسوب نمی‌شود.

اصول: آزمون رفتار واقعی؛ پوشش مسیرهای خطا؛ حفاظت از داده مالی؛ بررسی مسیرهای دور زدن کنترل‌ها؛ ثبت شواهد؛ تفکیک نتیجه تست از مجوز Merge، Release و Deployment.

## 2. لایه‌های آزمون
- Static analysis: Type Check، Lint، dependency/security scanning.
- Unit: منطق دامنه، محاسبات، قواعد کمیسیون و اعتبارسنجی.
- Integration: Database، Transaction، Outbox، Inbox و ارتباط ماژول‌ها.
- Contract: API، Event Schema و قرارداد Provider.
- E2E: جریان‌های اصلی کسب‌وکار.
- Security: هویت، مجوز، tenant isolation و privilege escalation.
- Concurrency: رقابت درخواست‌ها، idempotency و کنترل ظرفیت.
- Performance/Resilience/BCDR: بار، قطعی، بازیابی و صحت داده پس از بازیابی.

## 3. آزمون‌های مالی
Ledger باید توازن Debit/Credit، تغییرناپذیری ثبت‌ها، اصلاح با reversal/adjustment مرتبط، currency integrity و integer minor units را حفظ کند. Financial Unit of Work باید تغییرات کسب‌وکار، Ledger، Audit و Outbox را اتمیک ثبت کند.

Idempotency:
- کلید و payload یکسان: بازگشت نتیجه قبلی.
- کلید یکسان و payload متفاوت: رد و Audit.
- درخواست تکراری: بدون اثر مالی تکراری.
- اصلاح: عملیات جدید با ارتباط مستند.

UNKNOWN_OUTCOME:
- timeout شکست قطعی نیست.
- retry کور ممنوع.
- همان operation ID حفظ و نتیجه با شواهد معتبر بررسی شود.
- عملیات جدید برای دور زدن ابهام ساخته نشود.

## 4. Global Admission و چرخه‌ها
سه مفهوم مستقل‌اند: سقف جهانی پنج واحد فروش تسویه‌نشده؛ چرخه مشتری با بازه 24h پس از واحد پنجم و بررسی چرخه ناقص 72h پس از آخرین خرید؛ هدف SLA تسویه کمیسیون 24h. آزمون‌ها باید رقابت چندفروشگاهی، شناسه محصول مشترک، شمارنده نامطمئن، لغو/مرجوعی، تسویه تأییدنشده و جلوگیری از oversubscription را پوشش دهند.

شمول رزروهای فعال در سقف جهانی هنوز تصمیم نهایی بنیان‌گذار نیست و باید باز بماند.

## 5. آزمون امنیت و هویت
توکن نامعتبر/منقضی، issuer/audience نادرست، جعل actorId/tenantId/role، عضویت غیرفعال، تغییر مجوز بین احراز و اجرا، اجرای مستقیم Core بدون context معتبر، replay، JWKS outage، audit failure، دسترسی متقاطع tenant و privilege escalation باید آزموده شوند. TypeScript type branding به‌تنهایی مرز امنیتی نیست.

## 6. آزمون Event-Driven
Atomicity بین business state و Outbox؛ انتشار پس از commit؛ duplicate delivery؛ Inbox idempotency؛ ترتیب per-aggregate با aggregateVersion؛ پیام قدیمی؛ schema mismatch؛ consumer recovery؛ DLQ/replay؛ tenant isolation و منع اثر مالی تکراری.

## 7. محیط و داده آزمون
DEV، STAGING و PRODUCTION جدا باشند. داده آزمون مصنوعی یا ناشناس‌سازی‌شده باشد. Secretها، داده واقعی پرداخت و اطلاعات شخصی غیرضروری وارد Log یا مخزن نشوند. آزمون مخرب فقط در محیط مجاز اجرا شود.

## 8. CI Quality Gates
G0 Source/SHA؛ G1 Static؛ G2 Unit؛ G3 Integration؛ G4 Security؛ G5 Financial؛ G6 Contract؛ G7 E2E؛ G8 Resilience؛ G9 Independent Review. وضعیت‌ها: PASS، FAIL، BLOCKED، NOT_RUN و WAIVED_WITH_APPROVAL. معافیت باید دلیل، مالک، دامنه و تأیید داشته باشد؛ تست حیاتی امنیتی/مالی با waiver عادی نادیده گرفته نشود.

## 9. Coverage و Flaky Tests
Coverage شاخص کمکی است نه معیار کیفیت نهایی. مسیرهای خطا، branchهای حساس و رفتارهای مالی/امنیتی باید جداگانه بررسی شوند. آزمون ناپایدار باید مالک و برنامه اصلاح داشته باشد. درصد هدف Coverage پس از شناخت خط مبنای کد تعیین شود.

## 10. شواهد هر Test Run
حداقل: Test Run ID، Commit SHA، branch، environment، suite، زمان شروع/پایان، نتیجه، آزمون‌های skipped، failure evidence، reviewer و approval reference.

## 11. حاکمیت و پذیرش
Parvaneh عملیات GitHub مجاز را اجرا می‌کند؛ Haniyeh آمادگی حاکمیتی Merge را بررسی می‌کند؛ Shima و DeepSeek بازبین مستقل‌اند؛ بنیان‌گذار مرجع نهایی تصمیم‌های راهبردی و مجوز Merge/Release/Deploy است. موفقیت CI مجوز Merge نیست.

پذیرش معماری نیازمند تطبیق با کد واقعی، ماتریس ردیابی نیازمندی-آزمون، CI متصل به SHA دقیق، اجرای واقعی تست‌های حیاتی، بررسی skip/failure، بازبینی مستقل و تأیید بنیان‌گذار است.

## 12. تصمیم‌های باز
Framework آزمون، ابزار E2E/Security، اهداف Coverage/Performance، نگهداری گزارش‌ها و سیاست رسمی waiver هنوز انتخاب نشده‌اند. آزمون PostgreSQL/RLS نباید بدون دلیل معتبر skip شود.

## 13. محدودیت وضعیت
این سند طراحی مفهومی است؛ پیاده‌سازی، اجرای تست، CI، Security Scan یا پذیرش مستقل را اثبات نمی‌کند. هیچ مجوزی برای تغییر Production، Merge، Release یا Deployment صادر نمی‌کند.
