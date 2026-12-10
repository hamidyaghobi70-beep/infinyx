# گزارش QA — RINOVYX Android 0.2.1-beta

وضعیت: سورس ثبت‌شده؛ ساخت و نصب APK هنوز تأیید نشده است.

- ساختار Android Gradle و WebView wrapper از بسته سورس 0.2.1 ثبت شده است.
- شناسه بسته `ir.infinyx.app.beta`، نسخه `0.2.1-beta` و versionCode برابر 3 است.
- HTML و JavaScript پیش از ثبت با `node --check` بررسی شده‌اند.
- فایل‌های HTML و JavaScript در مخزن به‌صورت gzip/base64 نگهداری می‌شوند و Workflow آن‌ها را پیش از بررسی بازسازی می‌کند.
- مجوز INTERNET به Manifest اضافه نشده است؛ این نسخه local-only است.
- APK قبلی با گواهی Debug متفاوت از گواهی انتشار RINOVYX گزارش شده است؛ بنابراین نصب به‌عنوان Update بدون تطبیق امضا تضمین نمی‌شود.
- Keystore انتشار در مخزن قرار نگرفته و هیچ رمز یا کلید خصوصی به GitHub منتقل نشده است.
- ساخت Gradle، تست روی دستگاه واقعی، امضای انتشار و آزمون به‌روزرسانی در این مرحله انجام نشده‌اند.

این گزارش ادعای آمادگی انتشار یا اتصال به پلتفرم اصلی RINOVYX ندارد.


## تأیید ساخت CI — 2026-12-09

- GitHub Actions run: `48329374379`
- Commit مبنا: `17eb290de8a63bd5c11e584d3b672fe9451243c9`
- نتیجه Job ساخت Debug: SUCCESS
- مراحل موفق: آماده‌سازی Android SDK، بازیابی assetها، اعتبارسنجی JavaScript و اتصال HTML، اجرای `assembleDebug` و بارگذاری Artifact.
- Artifact: `RINOVYX-Android-0.2.1-debug`
- حجم ثبت‌شده: 827,987 بایت
- انقضای Artifact اعلام‌شده توسط GitHub: 2027-03-09

این تأیید فقط ساخت APK نوع Debug در CI است. نصب و اجرای واقعی روی دستگاه، آزمون چرخه عمر WebView، بررسی پایداری ذخیره‌سازی محلی، سازگاری با نسخه نصب‌شده، امضای Release و اتصال امن به Backend انجام‌شده محسوب نمی‌شوند. برنامه همچنان local-only و beta است.


## آخرین تأیید ساخت Android — 2026-12-09

این بخش وضعیت جدیدتر را ثبت می‌کند و جایگزین ادعای قبلیِ «ساخت APK هنوز تأیید نشده» در ابتدای گزارش است.

- Branch: `feat/rinovyx-android-shell-v0.2.1`.
- Commit مبنا: `b2571ee4254c597a4e2670e8866d3ab987ad7c10`.
- GitHub Actions run: `48381638698`.
- Job ساخت Android Debug: `completed / success`.
- Artifact: `RINOVYX-Android-0.2.1-debug`، حجم 827,987 بایت.
- Artifact download API: `https://api.github.com/repos/hamidyaghobi70-beep/infinyx/actions/artifacts/16324252385/zip`.
- Workflow run: `https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/48381638698`.

این نتیجه ساخت Debug در CI را تأیید می‌کند، نه نصب روی دستگاه واقعی، چرخه عمر WebView، امضای Release، حفظ سازگاری با APK قبلی یا اتصال به Backend. Manifest همچنان فاقد مجوز INTERNET است و نسخه همچنان local-only است. وضعیت Release برابر HOLD باقی می‌ماند.


## تأیید ساخت PR آزمایشی — 2026-12-10

- PR #176 head: `abcd84195f3c6f53207a73ca96b794875ad53129`.
- GitHub Actions push run: `48383411060` — Debug Build: SUCCESS.
- GitHub Actions pull_request run: `48383426540` — Debug Build: SUCCESS.
- Artifact: `RINOVYX-Android-0.2.1-debug`؛ حجم 827,987 بایت؛ قابل دریافت از Artifact همان run تا زمان انقضا.

این شواهد فقط build موفق Debug را ثابت می‌کنند. تست نصب و اجرا روی دستگاه واقعی، امضای Release، سازگاری update و اتصال به API انجام نشده‌اند. هیچ keystore یا secret در مخزن قرار نگرفته است.


## تأیید نهایی‌تر ساخت پس از سخت‌سازی Workflow — 2026-12-10

- Commit: `7cdd8c1e696f85e72cfa90d179532b9ba9b642ba`.
- GitHub Actions run: `48542010802` — SUCCESS.
- مراحل بازسازی assetها، اعتبارسنجی JavaScript/HTML، Gradle `assembleDebug` و بارگذاری Artifact موفق شدند.
- Artifact: `RINOVYX-Android-0.2.1-debug`، حجم 827,990 بایت؛ شناسه Artifact: `16404065896`.
- Workflow اکنون خطای واقعی sdkmanager در پذیرش مجوزها را پنهان نمی‌کند.

این همچنان فقط APK نوع Debug است. نصب روی دستگاه، امضای Release، آزمون update و اتصال Backend تأیید نشده‌اند.


## آخرین ساخت موفق پس از گزارش QA — 2026-12-10

- Commit دقیق: `603a9ce30c2265466a10712981549db2b1493134`.
- GitHub Actions run: `48543130006` — Job `build`: `completed / success`.
- Artifact: `RINOVYX-Android-0.2.1-debug`.
- Artifact ID: `16404146953`.
- حجم: 827,992 بایت.
- SHA-256: `70f0ef48d862a6796fd5b494c42554426e39f85190b152b2c79d73997957f946`.
- تاریخ ایجاد: 2026-12-10 12:13:52 UTC؛ انقضای اعلام‌شده: 2027-03-10 12:12:14 UTC.

این نتیجه جایگزین وضعیت قبلیِ «ساخت بعد از گزارش QA در حال اجراست» می‌شود. همچنان فقط ساخت Debug در CI تأیید شده است؛ نصب و اجرای واقعی روی گوشی، آزمون به‌روزرسانی، امضای Release با keystore بنیان‌گذار و اتصال امن Backend تأیید نشده‌اند. هیچ keystore یا secret در مخزن قرار نگرفته است. وضعیت انتشار: HOLD.


## نسخه آزمایشی 0.2.2 — 2026-12-11

- شاخه ساخت از کد امنیتی ادغام‌شده `f649017880e517f660295b05a7c480d92958496c` منشعب شده است.
- شناسه بسته به `ir.rinovyx.beta` تغییر کرده تا نصب آزمایشی کنار نسخه‌های قبلی ممکن باشد.
- انتخاب تصویر از طریق انتخاب‌گر امن سیستم به WebView افزوده شده است؛ این قابلیت به معنی آپلود به سرور نیست.
- مجوز اینترنت اضافه نشده و برنامه local-only باقی مانده است.
- ساخت APK و آزمون نصب روی گوشی باید بر اساس نتیجه CI و آزمون دستگاه ثبت شوند.
