# FIN-211 — حاکمیت زنجیره تأمین نرم‌افزار و تمامیت Artifact
# Software Supply Chain & Artifact Integrity Governance

**INFINYX | Draft 0.1 | نیازمند تصویب | پیاده‌سازی: تأییدنشده | آزمون: اجرا/تأییدنشده**

> پیش‌نویس بازتدوین‌شده از خلاصه‌های موجود است؛ متن اصلی بازیابی‌شده نیست و الزام مصوب اجرایی محسوب نمی‌شود.

## 1. هدف و دامنه
منشأ build، امضای artifact، SBOM، dependency pinning، provenance، CI isolation و release verification.

## 2. اصول حاکمیتی
Evidence first؛ fail safely؛ least privilege؛ جداسازی وظایف؛ تغییر کنترل‌شده؛ ثبت قابل ردیابی؛ عدم ادعای SLA یا آمادگی بدون داده عملیاتی.

## 3. الزامات چرخه عمر
- دارایی، مالک فنی، مالک کسب‌وکار، وابستگی‌ها و سطح اهمیت ثبت شوند.
- طراحی، تغییر، آزمون، انتشار، پایش، بازیابی و بازنشستگی رویه مستند داشته باشند.
- تغییرات ناسازگار، پرریسک یا دارای اثر عملیاتی نیازمند ارزیابی و تصویب جداگانه‌اند.
- timeout، retry محدود، idempotency، rollback و رفتار degraded تعریف شوند.
- محیط‌ها، داده‌ها، اسرار و دسترسی‌ها از هم جدا باشند.
- آزمون‌های بار/امنیت فقط با مجوز کتبی، scope، محیط و شروط توقف اجرا شوند.

## 4. کنترل‌های فنی
Registry و version pinning؛ CI با artifact provenance؛ health/readiness probes؛ quota و resource limits؛ configuration validation؛ dependency scanning؛ backup/restore یا recovery procedure در صورت کاربرد؛ alerting و audit trail. مقدار آستانه‌ها باید از baseline واقعی استخراج و تصویب شود.

## 5. شاخص‌ها
نرخ خطا، زمان بازیابی مشاهده‌شده، مصرف منابع، saturation، نرخ rollback، dependency vulnerabilities، درصد artifactهای دارای provenance، موفقیت health check و پوشش آزمون. شاخص‌ها به‌تنهایی تضمین availability نیستند.

## 6. شواهد
Inventory، dependency lockfiles، SBOM، build/CI run، commit SHA، configuration diff، test report، resource metrics، incident timeline و recovery evidence با زمان و مالک ثبت شوند.

## 7. آزمون‌های پذیرش پیشنهادی
خطای وابستگی مهار شود؛ پیکربندی نامعتبر از انتشار جلوگیری کند؛ محدودیت منابع اعمال شود؛ سلامت و آمادگی به‌درستی منعکس شوند؛ artifact با منبع build قابل ردیابی باشد؛ سناریوی بار فقط در محیط مجاز اجرا و نتیجه ثبت شود.

## 8. No-Go
نبود مالک یا baseline؛ artifact نامعتبر؛ آسیب‌پذیری بحرانی حل‌نشده؛ نبود isolation؛ نبود مسیر rollback/recovery؛ تجاوز از سقف منابع؛ یا آزمون بدون مجوز و شرط توقف.

## 9. وضعیت و اختیارات
این سند Draft است. تصویب، پیاده‌سازی، آزمون واقعی و بازبینی مستقل تأیید نشده‌اند. این سند مجوز تغییر main، merge، release، deploy یا اجرای تست عملیاتی صادر نمی‌کند. وابستگی‌ها باید با Master Index تطبیق داده شوند.
