# FIN-242 — حاکمیت ایمنی عملیاتی AI و خروجی پرریسک
# AI Operational Safety, Decision Failure Management & High-Risk Output Governance

**INFINYX | Draft 0.1 | نیازمند تصویب | پیاده‌سازی: تأییدنشده | آزمون: اجرا/تأییدنشده**

> پیش‌نویس بازتدوین‌شده از خلاصه‌های موجود است؛ متن اصلی بازیابی‌شده نیست و وضعیت اجرایی را اثبات نمی‌کند.

## 1. هدف و دامنه
uncertainty، hallucination، contradiction، refusal/abstention، escalation، output labeling و عدم اجرای خودکار.

## 2. اصول
ایمنی متناسب با ریسک؛ human oversight؛ evidence first؛ شفافیت محدودیت‌ها؛ حداقل‌سازی داده؛ ارزیابی مستقل؛ امکان توقف و rollback؛ عدم تبدیل پیشنهاد مدل به اقدام خودکار حساس.

## 3. الزامات چرخه عمر
- کاربرد، کاربران، تصمیم‌های تحت تأثیر و پیامد خطا مستند شوند.
- داده، مدل، prompt/config، نسخه، معیار ارزیابی و وابستگی‌ها ثبت شوند.
- کیفیت، factuality، robustness، drift و fairness متناسب با کاربرد سنجیده شود.
- عدم قطعیت و محدودیت مدل به کاربر/سیستم مصرف‌کننده منتقل شود؛ در نبود شواهد کافی abstain یا escalate شود.
- داده‌های آموزش/ارزیابی مجوز، provenance، نسخه و جداسازی مناسب داشته باشند.
- تغییر مدل یا dataset نیازمند ارزیابی اثر، regression و تأیید promotion است.
- تصمیم حساس، خروجی پرریسک یا اقدام برگشت‌ناپذیر نیازمند بازبینی انسانی مستقل است.

## 4. کنترل‌های فنی
Model/dataset registry؛ evaluation harness؛ version pinning؛ regression suite؛ drift monitoring؛ claim-level grounding در کاربرد مولد؛ bias testing؛ approval gateway؛ audit log؛ kill switch و rollback plan.

## 5. شاخص‌ها
کیفیت وظیفه، نرخ خطا و hallucination، groundedness، نرخ abstention، drift، شکاف fairness، پوشش داده دارای provenance، نرخ regression و تعداد تصمیم‌های ارجاع‌شده به انسان. معیارها باید با زمینه کاربرد تصویب شوند.

## 6. شواهد
Model card، dataset card، lineage، license record، evaluation report، benchmark version، prompt/config hash، review record، risk assessment، approval و monitoring report.

## 7. آزمون‌های پذیرش پیشنهادی
مجموعه آزمون مستقل اجرا شود؛ خروجی بی‌پشتوانه با عدم قطعیت/ارجاع همراه شود؛ تغییر نسخه regression را trigger کند؛ داده leakage شناسایی شود؛ دسترسی و اقدام خارج از scope رد شود؛ rollback در محیط مجاز بررسی شود.

## 8. No-Go
نبود هدف یا مالک؛ داده با منشأ/مجوز نامشخص؛ معیار ارزیابی نامتناسب؛ bias یا خطر بحرانی حل‌نشده؛ عدم امکان نظارت انسانی؛ نبود rollback یا شواهد معتبر.

## 9. وضعیت و اختیارات
این سند Draft است. تصویب، پیاده‌سازی، ارزیابی واقعی و بازبینی مستقل تأیید نشده‌اند. این سند مجوز آموزش/استقرار مدل، تغییر main، merge، release یا deploy صادر نمی‌کند. وابستگی‌ها باید با Master Index تطبیق داده شوند.
