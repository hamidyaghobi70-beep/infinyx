# FIN-258 — حاکمیت اتصال سرویس خارجی و API شخص ثالث
# External Services Integration, Third-Party APIs & Secure Agent Connectivity Governance

**INFINYX | Draft 0.1 | نیازمند تصویب | پیاده‌سازی: تأییدنشده | آزمون: اجرا/تأییدنشده**

> پیش‌نویس بازتدوین‌شده از خلاصه‌های موجود است؛ متن اصلی بازیابی‌شده نیست. تصویب، پیاده‌سازی، آزمون یا انطباق عملیاتی را اثبات نمی‌کند.

## 1. هدف و دامنه
integration gateway، API identity، scopes، secrets vault، schema validation، rate limits، webhook verification، egress policy و incident handling.

## 2. اصول حاکمیتی
Explicit trust؛ default deny؛ least privilege؛ تفکیک هویت از مجوز؛ human approval برای عملیات حساس؛ evidence first؛ fail safely؛ ثبت کامل و قابلیت توقف.

## 3. چرخه کنترل
- ثبت دارایی/Agent/اتصال، مالک، هدف، دامنه و طبقه‌بندی ریسک.
- ارزیابی هویت، policy، داده، مرز اعتماد، وابستگی و پیامد شکست.
- محدودسازی عملیات به allowlist، scope و مدت مشخص.
- اعتبارسنجی ورودی و خروجی؛ داده خارجی و promptهای بازیابی‌شده غیرقابل اعتمادند.
- اعمال timeout، retry محدود، idempotency و حالت UNKNOWN برای نتیجه مبهم.
- ثبت actor، target، action، policy decision، timestamp، correlation ID و نتیجه.
- بازبینی مستقل و تصویب صریح پیش از فعال‌سازی یا عملیات حساس.

## 4. کنترل‌های فنی
Registry نسخه‌دار؛ Gateway/PEP؛ PDP policy؛ secret isolation؛ schema validation؛ rate/size limits؛ audit logging بدون secret؛ emergency stop؛ revocation؛ human approval متصل به عملیات دقیق؛ regression و negative tests.

## 5. شاخص‌ها
درصد هویت‌ها/اتصال‌های دارای مالک، دسترسی‌های بازبینی‌شده، درخواست‌های ردشده، نرخ خطا و timeout، رخدادهای UNKNOWN، زمان ابطال credential، فراخوانی‌های خارج از scope و پوشش شواهد.

## 6. شواهد
ثبت‌نام و مالکیت، policy version، approval record، registry snapshot، logهای redacted، test report، revocation evidence، change history و commit SHA.

## 7. آزمون‌های پذیرش پیشنهادی
هویت نامعتبر یا scope اضافی رد شود؛ Agent نتواند مجوز خود را افزایش دهد؛ داده prompt injection سیاست را تغییر ندهد؛ retry موجب عملیات تکراری نشود؛ لغو دسترسی مؤثر باشد؛ توقف اضطراری فراخوانی جدید را متوقف کند.

## 8. No-Go
نبود هویت/مالک؛ نبود Gateway یا policy enforcement؛ secret افشاشده؛ مجوز بیش از حد؛ عدم قابلیت audit/revoke؛ عملیات حساس بدون تأیید انسانی؛ یا آزمون بحرانی ناموفق.

## 9. وضعیت و اختیارات
این سند Draft است. تصویب رسمی، پیاده‌سازی، آزمون واقعی و بازبینی مستقل تأیید نشده‌اند. برای FIN-258 نیز وجود عملیاتی Integration Gateway اثبات نشده است. این سند مجوز اتصال واقعی، عملیات مالی، امضا، انتقال دارایی، تغییر main، merge، release یا deploy صادر نمی‌کند. وابستگی‌ها باید با Master Index تطبیق داده شوند.
