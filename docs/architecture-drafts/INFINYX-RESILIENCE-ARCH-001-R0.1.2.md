# INFINYX-RESILIENCE-ARCH-001

**Version:** R0.1.2
**Section:** AS
**Title:** Platform Reliability, Resilience, Disaster Recovery & Business Continuity Architecture
**Status:** ARCHITECTURE DRAFT — NOT APPROVED

## Version History

| Version | Basis | Change Summary | Approval Status |
|---|---|---|---|
| R0.1.0 | Initial architecture draft | Initial AS-01 through AS-39 baseline | Not approved |
| R0.1.1 | Review findings AS-F01 through AS-F08 | Clarified durability/RPO, recovery levels/RTO, fencing and write authority, backup/restore security, financial reconciliation, crisis decision rights, SLI/SLO governance, and tenant-scoped recovery evidence | Not approved |
| R0.1.2 | AS-F01, AS-F03, AS-F04, AS-F05, AS-F07, AS-F08, AS-N01, AS-N02, AS-N03 | Tightened commit/RPO evidence, quorum and fencing fail-closed rules, backup/key separation, reconciliation states and source hierarchy, reproducible SLI/Error Budget and maintenance exception governance, tenant recovery controls, and per-service three-level RTO matrix | Not approved |

R0.1.0 and R0.1.1 remain immutable historical references. This file is a new revision based on the verified R0.1.1 source; it does not assert that any capability has been implemented or operationally tested.

## AS-01 — Architectural Objectives

اهداف اصلی:

1. حفظ دسترس‌پذیری قابلیت‌های حیاتی پلتفرم.
2. جلوگیری از ازدست‌رفتن داده‌های تجاری و مالی.
3. بازیابی کنترل‌شده پس از خرابی.
4. کاهش اثر خرابی یک مؤلفه بر سایر دامنه‌ها.
5. حفظ صحت عملیات سفارش، پرداخت، Attribution و Commission.
6. تعریف اهداف قابل‌اندازه‌گیری برای Recovery.
7. فراهم‌کردن امکان ادامه محدود عملیات در شرایط اختلال.
8. جلوگیری از بازیابی ناقص یا ناسازگار داده‌ها.
9. ایجاد قابلیت تشخیص، مهار و مدیریت بحران.
10. حفظ شواهد لازم برای ممیزی پس از حادثه.

## AS-02 — Core Reliability Principles

اصول پایه:

- **Correctness Before Availability:** در عملیات حساس مالی، صحت بر دسترس‌پذیری اولویت دارد.
- **Graceful Degradation:** قابلیت‌های غیرحیاتی باید بدون مختل‌کردن هسته فروش غیرفعال یا محدود شوند.
- **No Silent Data Loss:** ازدست‌رفتن داده نباید بدون تشخیص و گزارش باقی بماند.
- **Recovery Must Be Verified:** بازیابی موفق فقط با بالا آمدن سرویس اثبات نمی‌شود.
- **Failure Isolation:** خرابی یک سرویس نباید بدون ضرورت به کل پلتفرم سرایت کند.
- **Idempotent Recovery:** اجرای مجدد عملیات بازیابی نباید اثر تکراری ایجاد کند.
- **Evidence-Preserving Recovery:** شواهد و سوابق حادثه باید حفظ شوند.
- **Human-Controlled Critical Recovery:** بازیابی عملیات حساس باید تحت کنترل نقش انسانی مجاز باشد.
- **No Unverified Failover:** انتقال سرویس به محیط جایگزین بدون بررسی صحت داده مجاز نیست.

## AS-03 — Reliability Domain Model

موجودیت‌های اصلی:

| موجودیت | مسئولیت |
|---|---|
| Reliability Objective | هدف قابلیت اطمینان |
| Service Dependency | وابستگی سرویس |
| Failure Domain | محدوده بالقوه خرابی |
| Incident | رویداد مختل‌کننده |
| Recovery Plan | برنامه بازیابی |
| Recovery Execution | اجرای بازیابی |
| Recovery Checkpoint | نقطه بازیابی |
| Backup Artifact | نسخه پشتیبان |
| Restore Validation | اعتبارسنجی بازیابی |
| Continuity Plan | برنامه تداوم کسب‌وکار |
| Resilience Assessment | ارزیابی تاب‌آوری |
| Recovery Evidence | شواهد بازیابی |

هر موجودیت باید شناسه، مالک، دامنه، نسخه و تاریخچه مشخص داشته باشد.

## AS-04 — Service Criticality Classification

سرویس‌ها باید براساس اهمیت کسب‌وکار طبقه‌بندی شوند.

| سطح | تعریف | نمونه |
|---|---|---|
| Critical | توقف آن می‌تواند باعث خسارت جدی یا ناسازگاری مالی شود | ثبت سفارش حساس، Ledger، احراز هویت |
| High | اختلال آن عملیات اصلی را به‌شدت محدود می‌کند | پیام‌رسانی فروش، Attribution |
| Medium | اختلال آن قابل‌تحمل و موقت است | گزارش‌گیری عملیاتی |
| Low | توقف آن اثر فوری و جدی بر عملیات ندارد | تحلیل‌های غیرضروری و پردازش‌های پس‌زمینه غیرحیاتی |

طبقه‌بندی باید توسط مالک سرویس پیشنهاد و از مسیر Governance تصویب شود.

## AS-05 — Service Level Objectives

برای هر سرویس، SLI باید از داده خام قابل‌ردیابی محاسبه شود. **SLI** شاخص اندازه‌گیری‌شده، **SLO** هدف داخلی برای همان شاخص و پنجره، و **SLA** تعهد قراردادی خارجی است؛ وجود SLO به‌تنهایی SLA یا تضمین دسترس‌پذیری ایجاد نمی‌کند.

**تعریف SLI و فرمول‌ها (برای هر سرویس و هر پنجره):**

| SLI | صورت (Numerator) | مخرج (Denominator) | منبع و روش |
|---|---|---|---|
| Availability / Good Request Ratio | تعداد درخواست‌های واجد شرایط که پاسخ معتبر و موفق گرفته‌اند | کل درخواست‌های واجد شرایط دریافت‌شده در مرز ورودی سرویس | Gateway و Service telemetry با request ID؛ پاسخ‌های 5xx، timeout و خطای داخلی ناموفق‌اند؛ خطای مصرف‌کننده فقط در صورت تعریف صریح از مخرج خارج می‌شود |
| Latency Compliance | تعداد درخواست‌های واجد شرایط با latency کمتر یا مساوی آستانه مصوب | کل درخواست‌های واجد شرایط دارای اندازه‌گیری معتبر | timestampهای monotonic در مرز دریافت و پاسخ؛ آستانه هر سرویس باید جداگانه تصویب شود؛ p50/p95/p99 نیز گزارش شوند |
| Error Rate | تعداد درخواست‌های واجد شرایط با خطای منتسب به سرویس | کل درخواست‌های واجد شرایط | طبقه‌بندی خطا از Gateway و سرویس؛ دسته‌های حذف‌شده باید نسخه‌بندی و قابل ممیزی باشند |
| Queue Completion Ratio | پیام‌های واجد شرایط که در مهلت تعریف‌شده پردازش و ACK معتبر شده‌اند | کل پیام‌های واجد شرایط پذیرفته‌شده به‌صورت پایدار | Broker/Queue، Event ID، durable-accept timestamp و consumer ACK |
| Queue Processing Delay | برای هر پیام، زمان ACK نهایی منهای زمان پذیرش پایدار؛ گزارش توزیع و درصد در محدوده هدف | همه پیام‌های واجد شرایط با هر دو timestamp معتبر | timestampهای سمت سامانه و clock-health evidence؛ داده ناقص جداگانه گزارش شود |
| Data Freshness | رویدادهایی که در مهلت تازگی مصوب قابل مشاهده شده‌اند | کل رویدادهای واجد شرایط تولیدشده | event timestamp معتبر، ingestion timestamp و مشاهده‌پذیری؛ رویداد گمشده نباید از مخرج حذف شود |
| Recovery RTO/RPO | زمان واقعی بازیابی یا اختلاف آخرین Durable Commit با نقطه بازیابی | هر حادثه/آزمون واجد شرایط به‌عنوان نمونه مستقل | شواهد AS-17 و AS-18؛ نمونه‌ها تجمیع شوند اما هیچ آزمون ناموفق حذف نشود |

**پنجره و بازتولید:** پنجره گزارش پیش‌فرض ۳۰ روز متحرک است؛ پنجره‌های تشخیصی ۵ دقیقه، ۱ ساعت و ۶ ساعت جداگانه نگهداری می‌شوند. هر گزارش باید تعریف و نسخه SLI، سرویس، Tenant Scope در صورت ارتباط، timezone، شروع/پایان پنجره، numerator، denominator، آستانه، منبع داده، query/روش محاسبه و زمان تولید را ثبت کند. داده خام و رخدادهای حذف‌شده باید حفظ شوند تا محاسبه مستقل قابل‌بازتولید باشد. فقدان یا خرابی telemetry وضعیت UNKNOWN است، نه موفقیت.

**قواعد حذف:** خطاهای Provider، شبکه، منطقه، وابستگی و maintenance که بر تجربه مشتری اثر گذاشته‌اند به‌طور پیش‌فرض در SLI باقی می‌مانند. حذف فقط طبق قاعده ازپیش‌تعریف‌شده، نسخه‌بندی‌شده و تأییدشده در AS-06 مجاز است؛ گزارش باید هم مقدار خام و هم مقدار پس از استثنا را نشان دهد. هیچ رویدادی از داده خام حذف نمی‌شود.

**سطوح بازیابی سرویس:** Read-only فقط خواندن داده Integrity-checked؛ Limited Service فقط عملیات فهرست‌شده و مصوب؛ Full Service پس از Integrity، Dependency، Security، Tenant و Reconciliation checks. سطح سرویس در گزارش SLI/RTO مشخص شود.

SLOهای اولیه پیشنهادی قبلی اهداف طراحی باقی می‌مانند، نه تضمین عملیاتی. اهداف هر سرویس باید با فرمول فوق، ظرفیت، وابستگی‌ها و هزینه اعتبارسنجی و تصویب شوند. Commission Ledger معیار صحت و سازگاری دارد و نباید دسترس‌پذیری جایگزین صحت مالی شود.

## AS-06 — Error Budget Governance

Error Budget برای هر سرویس از SLO مصوب و SLI قابل‌بازتولید محاسبه می‌شود: اگر SLO نسبت موفقیت باشد، بودجه خطا در پنجره برابر است با (1 − SLO) × تعداد نمونه‌های واجد شرایط. مقدار مصرف‌شده، باقیمانده، پنجره، نسخه SLI/SLO و numerator/denominator باید گزارش شود.

1. آستانه‌های طراحی: هشدار در ۵۰٪ مصرف، بازبینی اولویت و برنامه اصلاح در ۷۵٪، توقف انتشار تغییرات غیرضروری در ۱۰۰٪. این آستانه‌ها تا تصویب Governance، پیشنهاد طراحی‌اند.
2. رخدادهای Provider، شبکه، زیرساخت و وابستگی که بر مشتری اثر دارند در محاسبه باقی می‌مانند.
3. داده ناقص، تأخیر telemetry یا منبع نامعتبر به‌عنوان UNKNOWN گزارش می‌شود؛ بودجه مصرف‌نشده فرض نمی‌شود.
4. تمام محاسبات باید با داده خام، نسخه فرمول، پنجره و query قابل بازتولید باشند.
5. Error Budget اختیار کاهش کنترل‌های امنیتی، مالی، Tenant Isolation، Audit یا اختیارات Founder را ایجاد نمی‌کند.
6. نگهداری برنامه‌ریزی‌شده طبق ضوابط زیر ثبت می‌شود؛ حذف از SLO تنها برای پنجره مصوب و با تأیید مستقل مجاز است. مقدار خام شامل maintenance نیز همواره گزارش می‌شود.
7. Maintenance Window باید زمان شروع/پایان، سرویس‌ها و Tenantهای متاثر، اثر مشتری، مالک، برنامه بازگشت، حداکثر مدت کل مجاز و سقف تمدید را پیش از اجرا ثبت کند. سقف عددی عمومی بدون ظرفیت‌سنجی تعیین نمی‌شود؛ برای هر سرویس/تغییر، حداکثر مدت کل و حداکثر یک تمدید با مدت مشخص باید پیشاپیش تصویب شود. تمدید فقط یک‌بار، در سقف مصوب، با تأیید مستقل جدید، دلیل، اثر به‌روزشده بر مشتری و زمان پایان جدید مجاز است. عبور از سقف مصوب تمدید، maintenance برنامه‌ریزی‌شده نیست؛ باید به‌عنوان Incident/maintenance اضطراری ثبت شود و از SLO حذف نمی‌شود.
8. نگهداری اضطراری Maintenance برنامه‌ریزی‌شده محسوب نمی‌شود و از SLO حذف نمی‌گردد؛ در صورت نیاز با Incident ID و اثر کامل گزارش می‌شود.
9. هیچ استثنایی داده خام، لاگ، رخداد یا شواهد اثر مشتری را حذف نمی‌کند. استثنا باید در گزارش SLO آشکار و قابل ممیزی باشد.

**تفکیک نقش‌ها:** درخواست‌کننده/مالک نگهداری نمی‌تواند به‌تنهایی استثنای SLO را تأیید کند. تأییدکننده مستقل باید خارج از زنجیره اجرای تغییر باشد و اختیار Governance مصوب داشته باشد؛ در نبود نقش یا گردش‌کار اثبات‌شده، استثنا اعمال نمی‌شود. هر تمدید نیازمند تأیید مجدد است.

## AS-07 — Failure Domain Architecture

محدوده‌های خرابی باید مستقل و قابل‌شناسایی باشند:

- Application Failure
- Database Failure
- Storage Failure
- Network Failure
- Cloud/Infrastructure Failure
- External Provider Failure
- Queue/Broker Failure
- Identity Provider Failure
- AI Provider Failure
- Security Incident
- Human Operational Error
- Regional Disaster

خرابی یک Failure Domain نباید بدون کنترل به دامنه‌های دیگر گسترش یابد.

## AS-08 — Dependency Mapping

برای هر سرویس باید وابستگی‌های مستقیم و غیرمستقیم ثبت شوند.

نمونه:

`Sales Agent → AI Gateway → Model Provider`

`Order Management → Product Catalog → Inventory`

`Commission → Attribution → Order Evidence → Contract Version`

اطلاعات هر وابستگی:

- Dependency ID
- Provider یا Service Name
- Criticality
- Failure Behavior
- Timeout Policy
- Retry Policy
- Fallback Policy
- Owner
- Health Signal

وابستگی ناشناخته یا فاقد مالک باید یک ریسک معماری محسوب شود.

## AS-09 — Graceful Degradation Architecture

در زمان اختلال، سرویس‌ها باید بتوانند قابلیت‌های غیرحیاتی را محدود کنند.

نمونه‌ها:

- اختلال AI Provider: دریافت پیام و ثبت Lead ادامه یابد؛ تولید پاسخ هوشمند متوقف شود.
- اختلال Analytics: ثبت رخدادهای ضروری ادامه یابد؛ گزارش‌های غیرضروری به تأخیر بیفتند.
- اختلال Notification Provider: پیام در صف مجاز نگهداری شود؛ ارسال مجدد کنترل‌شده باشد.
- اختلال Product Search: از آخرین Snapshot معتبر فقط در محدوده مجاز استفاده شود.
- اختلال سرویس Trust: تصمیم‌های حساس جدید بدون بررسی لازم صادر نشوند.

Degradation نباید باعث ایجاد سفارش جعلی، تأیید پرداخت یا تغییر Ledger شود.

## AS-10 — Circuit Breaker & Timeout Governance

برای وابستگی‌های خارجی و داخلی:

- Timeout محدود
- Circuit Breaker
- Retry با Backoff
- Jitter
- Concurrency Limit
- Bulkhead Isolation
- Failure Classification

باید تعریف شوند.

Retry برای عملیات غیرIdempotent بدون مکانیزم جلوگیری از تکرار ممنوع است.

## AS-11 — Retry & Replay Safety

تمام عملیات قابل‌تکرار باید سیاست Replay مشخص داشته باشند.

1. Idempotency Key یکتا و پایدار برای عملیات حساس؛ دامنه یکتایی و مدت نگهداری تعریف شود.
2. ثبت شناسه عملیات اصلی و شناسه همبستگی کسب‌وکار.
3. درخواست تکراری با همان کلید و payload باید نتیجه قبلی را بازگرداند؛ کلید با payload متفاوت رد و ثبت شود.
4. محدودیت Retry، Backoff، Jitter و سقف زمانی Replay تعریف شود.
5. علت، عامل، زمان، نسخه Schema و نتیجه هر تلاش ثبت شود.
6. خطای موقت، دائمی و نتیجه نامشخص از هم تفکیک شوند.
7. نتیجه نامشخص به **UNKNOWN / RECONCILIATION_REQUIRED** منتقل می‌شود؛ موفقیت یا شکست فرض نمی‌شود و Retry اثرگذار مالی تا تطبیق ممنوع است.
8. Replay فقط از فرآیند کنترل‌شده، با ثبت درخواست‌کننده، تأیید لازم و قابلیت توقف انجام شود.
9. شناسه‌های Order، Payment، Refund، Commission و Settlement در زنجیره correlation حفظ شوند.
10. وضعیت مالی در همه دامنه‌های مرتبط باید یکی از این مقادیر باشد: **CONFIRMED** (ثبت پایدار و مرجع معتبر تأیید کرده)، **REJECTED** (رد قطعی با شاهد مرجع)، **UNKNOWN** (نتیجه نامعلوم)، **DISPUTED** (دو یا چند شاهد معتبر متعارض)، **RECONCILIATION_REQUIRED** (نیازمند تطبیق). انتقال وضعیت باید append-only، همراه actor، زمان، منبع و دلیل باشد.
11. ترتیب رویدادها بر اساس sequence معتبر دامنه کنترل شود؛ duplicate، gap، late arrival و out-of-order به‌صورت مستقل ثبت شوند. زمان دریافت به‌تنهایی ترتیب مالی را اثبات نمی‌کند.

Replay نباید اثر تکراری مالی ایجاد کند. معیار پذیرش: تکرار کلید و payload یک اثر کسب‌وکاری داشته باشد؛ کلید با payload متفاوت رد شود؛ وضعیت نامشخص تا تطبیق حل‌نشده بماند و هر اختلاف انسانی رسیدگی و Audit شود.

## AS-12 — Queue & Event Resilience

برای صف‌ها و رویدادها:

- Durable Queue در صورت نیاز عملیاتی
- Message Acknowledgment پس از ثبت پایدار و پردازش معتبر مطابق قرارداد پیام
- Dead Letter Queue با علت و شواهد
- Retry Scheduling با Backoff، Jitter و سقف تلاش
- Duplicate Detection با Event ID و Idempotency Key
- Event Ordering در جریان حساس با Aggregate/Partition Key و sequence/version
- Consumer Recovery با checkpoint قابل‌اعتبارسنجی
- Schema Versioning و سازگاری مصرف‌کننده
- Poison Message Isolation بدون حذف خاموش
- ثبت Tenant ID و correlation identifiers در envelope رویداد

ترتیب فقط در محدوده‌ای تضمین‌شده تلقی می‌شود که transport و partitioning آن را تضمین کنند. مصرف‌کننده باید sequence gap، رویداد دیررس و تکراری را تشخیص دهد. رویداد خارج از ترتیب با اثر مالی قرنطینه و برای Reconciliation ارجاع شود؛ مرتب‌سازی حدسی ممنوع است.

معیار پذیرش: هر پیام Event ID، Tenant Scope، schema version و correlation ID قابل‌ردیابی دارد؛ پیام شکست‌خورده در DLQ با علت باقی می‌ماند؛ Replay پیام اثر تکراری ایجاد نمی‌کند.

## AS-13 — Database Resilience

الزامات پایگاه داده:

- Backup منظم
- Point-in-Time Recovery در صورت پشتیبانی
- Transaction Integrity
- Connection Pool Limits
- Replication Monitoring
- Consistency Verification
- Migration Governance
- Recovery Testing

Replication به‌تنهایی جایگزین Backup نیست؛ خرابی منطقی یا حذف اشتباه ممکن است به Replica نیز منتقل شود.

## AS-14 — Data Durability & Consistency

برای داده‌ها باید سطح اهمیت و سیاست دوام مشخص شود.

| نوع داده | الزام |
|---|---|
| Account & Identity | حفظ صحت و قابلیت بازیابی |
| Order | جلوگیری از حذف یا ثبت تکراری |
| Payment Evidence | حفظ منشأ، تاریخچه و نتیجه تأیید |
| Commission Ledger | حفظ ترتیب، ثبت پایدار و قابلیت بازسازی/تطبیق |
| Attribution | حفظ تاریخچه منشأ مشتری |
| Conversation | نگهداری مطابق سیاست داده |
| Analytics | امکان بازسازی از داده مرجع در صورت امکان |
| Cache | قابلیت بازتولید از منبع معتبر |

**مرزهای پذیرش و ثبت:** (۱) Request Received یعنی درخواست در مرز ورودی دریافت شده؛ (۲) Accepted/Queued یعنی درخواست طبق قرارداد به‌طور موقت یا پایدار پذیرفته شده و پاسخ باید نوع پذیرش را دقیق بیان کند؛ (۳) Pending Commit یعنی نتیجه نوشتن هنوز قطعی نیست؛ (۴) Durable Commit فقط وقتی رخ می‌دهد که datastore مرجع، تمام اجزای لازم برای invariant تراکنش را طبق تضمین مستند خود پایدار کرده و شاهد قابل‌ردیابی ارائه کرده باشد. حافظه، buffer، صف غیرپایدار یا ACK واسط به‌تنهایی Durable Commit نیست.

**شواهد Durable Commit:** transaction/record ID، commit timestamp سمت سامانه، datastore و نسخه، وضعیت durability/replication، شناسه درخواست و correlation، tenant scope، و در صورت پشتیبانی read-after-write از مرجع یا شاهد مستقل پایدارسازی. صرف خواندن از cache یا replica با consistency نامعلوم شاهد کافی نیست. روش و retention شواهد باید در پیاده‌سازی مشخص شود.

**Timeout و نتیجه نامشخص:** اگر پاسخ Commit timeout شود، اتصال قطع شود یا ACK گم شود، وضعیت **UNKNOWN / PENDING RECONCILIATION** است. پیش از هر Retry باید با همان idempotency key و شناسه تراکنش، مرجع اصلی استعلام شود. سیستم نباید موفقیت یا شکست قطعی اعلام کند؛ Retry جدید با شناسه جدید ممنوع است تا نتیجه قبلی روشن شود. عملیات مالی و اعلام موفقیت مشتری فقط پس از اثبات Durable Commit و تأیید مرجع لازم مجاز است.

**پاسخ API:** «دریافت شد» فقط دریافت را می‌رساند؛ «پذیرفته شد» فقط سطح پذیرش قرارداد را؛ «ثبت شد/موفق» فقط پس از Durable Commit و کنترل‌های دامنه‌ای لازم صادر می‌شود. در وضعیت نامشخص پاسخ باید pending/unknown باشد.

**وابستگی و اثبات:** تضمین durability، synchronous/asynchronous replication، quorum، write concern، flush/fsync، failover semantics و read consistency به datastore و Storage انتخابی وابسته‌اند. تا زمان انتخاب، پیکربندی، آزمون خرابی و بازیابی و جمع‌آوری شواهد مستقل، هر تضمین مربوطه **NOT PROVEN** است. هدف معماری RPO با RPO اندازه‌گیری‌شده محیط واقعی یکسان نیست؛ هیچ هدف RPO یا ادعای durability به‌عنوان دستاورد عملیاتی معرفی نشود.

## AS-15 — Backup Architecture

هر Backup باید مشخصات زیر را داشته باشد:

- Backup ID، Source و Source Version
- Tenant Scope و Scope اجزا
- Backup Type و شناسه parent/dependency برای زنجیره incremental/differential
- Creation Time و نقطه زمانی داده
- Encryption Algorithm و Key Reference (نه خود کلید)
- Integrity Hash و الگوریتم Hash؛ در صورت پشتیبانی، امضای manifest
- Storage Location و Failure Domain
- Retention Period، Verification Status و Restore Test Reference
- Creator/Service Identity و Audit Reference

انواع Backup شامل Full، Incremental، Differential، Database Snapshot، Object Storage، Configuration و Audit/Evidence Backup است.

**مرز امنیتی:** مخزن Backup و محیط Restore از Production جدا باشند. هویت‌ها، credentialها، شبکه و policyهای دسترسی مستقل و حداقلی باشند. نقش‌های Backup Writer، Backup Reader, Retention/Delete Administrator، Restore Operator و Approver جدا شوند؛ هیچ هویت واحدی نباید به‌طور پیش‌فرض همه دسترسی‌ها را داشته باشد. خواندن، نوشتن، حذف، تغییر retention، export و Restore مجوزهای مجزا و Audit مستقل دارند.

**اعتبارسنجی زنجیره:** پیش از Restore، وجود و ترتیب Full و تمام اجزای وابسته تا نقطه بازیابی بررسی شود؛ hash هر جزء، manifest، نسخه ابزار/فرمت و سازگاری schema تأیید شوند. زنجیره ناقص یا دارای hash mismatch قرنطینه و غیرقابل Restore عملیاتی است.

**چرخه عمر کلید:** کلید رمزنگاری در KMS/HSM یا سازوکار مدیریت کلید مستقل از مخزن Backup نگهداری شود؛ مالک، purpose، نسخه، زمان ایجاد، rotation، وضعیت فعال/منسوخ/ابطال‌شده و وابستگی artifactها ثبت شود. دسترسی با least privilege، تفکیک وظایف و تأیید چندنقشی برای بازیابی کلیدهای حساس کنترل شود. Rotation نباید Backupهای قدیمی را غیرقابل‌بازیابی کند؛ نسخه‌های کلید لازم تا پایان retention و آزمون Restore نگهداری شوند. ابطال کلید compromise‌شده باید با برنامه re-encryption یا محدودسازی و تصمیم ثبت‌شده همراه باشد. بازیابی اضطراری کلید باید از مسیر break-glass مصوب، دو نفره، محدود به زمان و کاملاً Audit شده انجام شود. کلید یا secret در سند، manifest عمومی یا log قرار نگیرد.

Backup بدون manifest معتبر، integrity check، Tenant Scope و دسترسی مجاز به کلید لازم، «قابل بازیابی تأییدشده» محسوب نمی‌شود.

## AS-16 — Backup Isolation & Protection

برای حفاظت از نسخه‌های پشتیبان:

1. دسترسی خواندن، نوشتن، حذف، تغییر retention، export و Restore مجوزهای مستقل داشته باشند.
2. Credentialهای Backup از محیط اجرایی و دسترسی عمومی Production جدا باشند؛ credential مشترک یا دائمی تا حد امکان ممنوع است.
3. نسخه‌های حیاتی در برابر حذف تصادفی یا تغییر غیرمجاز با کنترل دسترسی، retention lock یا سازوکار معادل محافظت شوند.
4. Immutable/Object Lock فقط در صورت پشتیبانی واقعی Storage، تنظیم صحیح و آزمون مستقل ادعا شود؛ در غیر این صورت **NOT PROVEN**.
5. نسخه پشتیبان در Failure Domain مستقل نگهداری شود؛ استقلال واقعی باید با شواهد حساب/دسترسی/دامنه خرابی اثبات شود.
6. دسترسی، export، حذف، تغییر retention، تغییر policy و Restore ثبت و دوره‌ای بازبینی شوند.
7. صحت نسخه‌ها و دسترسی‌پذیری کلیدها دوره‌ای بررسی شود؛ شکست بررسی باید هشدار و ثبت شود.
8. محیط Restore به‌طور پیش‌فرض قرنطینه و از Production جدا باشد؛ شبکه، credential، egress و دسترسی خارجی محدود شوند.
9. خروجی Restore تا تکمیل Malware/Integrity/Schema/Tenant checks به Production یا مصرف‌کننده واقعی متصل نشود.
10. Backup Operator، Restore Operator و Approver تفکیک شوند؛ برای عملیات حساس تأیید دو نفره لازم است.
11. حذف اضطراری یا انقضای retention باید دارای دلیل، scope، تأیید مستقل و شواهد Audit باشد؛ هیچ حذف خاموشی مجاز نیست.
12. در فقدان کلید، ناسازگاری نسخه یا عدم احراز مجوز، Restore متوقف و در وضعیت **NOT AUTHORIZED / NOT PROVEN** باقی بماند؛ دور زدن رمزنگاری یا کنترل دسترسی ممنوع است.

Backup متصل به همان محیط آسیب‌دیده تنها نسخه بازیابی نباشد. جداسازی فیزیکی، immutable بودن یا multi-region بودن زیرساخت بدون شواهد پیکربندی و آزمون مستقل ادعا نشود.

## AS-17 — Recovery Point Objective

RPO حداکثر بازه زمانی داده‌ای است که بین آخرین وضعیت پایدار و نقطه بازیابی معتبر ممکن است از دست برود.

**مرز مبنا:** مبنای RPO آخرین رویداد/تراکنش Durable Commit شده در منبع مرجع است، نه زمان دریافت درخواست، زمان کلاینت، ACK غیرپایدار یا آخرین پیام مشاهده‌شده در cache. برای چند datastore، invariant کسب‌وکار فقط زمانی پایدار است که تمام اجزای لازم commit شده باشند.

**روش اندازه‌گیری:** در هر Restore یا حادثه، آخرین شناسه/sequence و timestamp رویدادهای Durable Commit شده در منبع مرجع با آخرین رویداد بازیابی‌شده و اعتبارسنجی‌شده مقایسه شود. اختلاف زمانی بر اساس ساعت همگام‌شده و اختلاف sequence/تعداد رکورد گزارش شود. برای جریان مالی، شناسه تراکنش‌های مفقود، تکراری، دیررس یا نامشخص نیز ثبت شوند. منبع داده شامل commit log/transaction metadata مرجع، backup manifest، recovery checkpoint و شواهد آزمون است؛ timestamp صرفاً کلاینتی مبنای اثبات نیست.

**رفتار نامشخص:** اگر ACK پایدار گم شده یا وضعیت Commit معلوم نیست، عملیات UNKNOWN باقی می‌ماند تا از منبع مرجع/Provider تطبیق شود. نه موفقیت و نه شکست فرض نمی‌شود و Retry اثرگذار مالی تا رفع ابهام مسدود است.

| دامنه | RPO هدف طراحی اولیه |
|---|---|
| Commission Ledger | نزدیک به صفر، مشروط به Durable Commit اثبات‌شده و آزمون |
| Order Records | حداکثر 5 دقیقه، مشروط به سنجش محیط |
| Payment Evidence | نزدیک به صفر، مشروط به ثبت پایدار و تطبیق |
| Attribution | حداکثر 15 دقیقه، مشروط به سنجش محیط |
| Conversations | حداکثر 30 دقیقه، مشروط به سنجش محیط |
| Analytics | حداکثر 24 ساعت، مشروط به سنجش محیط |

این مقادیر اهداف طراحی‌اند، نه تضمین عملیاتی. RPO واقعی از آخرین commit پایدار، نقطه بازیابی و شناسه رکورد قابل‌ممیزی محاسبه شود. تا انتخاب و آزمون Storage، Replication، Backup cadence و رفتار failover، RPO واقعی **NOT PROVEN** است. هدف RPO و مقدار اندازه‌گیری‌شده باید جداگانه گزارش شوند؛ هر عدم تحقق یا فقدان داده صریحاً اعلام شود.

## AS-18 — Recovery Time Objective

RTO زمان سپری‌شده از اعلام رسمی شروع Recovery تا رسیدن سرویس به سطح بازیابی مشخص و تأییدشده است.

**شروع:** timestamp ثبت‌شده در Incident/Recovery Log هنگام تصمیم رسمی برای آغاز بازیابی؛ زمان کشف اولیه جداگانه ثبت می‌شود.

**پایان:** تکمیل آزمون‌های سطح هدف و تأیید Service Owner و نقش‌های لازم. برای Full Service، Integrity، Dependency، Security، Tenant Scope و Reconciliation نیز باید قبول شده باشند؛ بالا آمدن process یا health endpoint کافی نیست.

**سطوح:** Read-only یعنی خواندن امن داده معتبر؛ Limited Service یعنی فقط قابلیت‌های مجاز Business Continuity؛ Full Service یعنی قابلیت‌های مصوب پس از همه اعتبارسنجی‌ها.

**اهداف سرویس‌های حیاتی:** با توجه به نبود شواهد ظرفیت، توپولوژی، زمان Restore و وابستگی‌های انتخاب‌شده، هیچ مقدار عددی واقع‌بینانه برای این سه سرویس تعیین نمی‌شود. همه موارد زیر **TBD — REQUIRES CAPACITY VALIDATION** هستند و صرفاً هدف طراحیِ تعیین‌نشده‌اند، نه تضمین:

| سرویس | سطح | هدف RTO | شروع اندازه‌گیری | پایان اندازه‌گیری | وابستگی‌ها/پیش‌نیازها | معیار تأیید و شواهد |
|---|---|---|---|---|---|---|
| Authentication | Read-only | TBD — REQUIRES CAPACITY VALIDATION | ثبت تصمیم Recovery | احراز هویت خواندنی/اعتبارسنجی‌شده و تأیید Owner | Identity Store، کلیدها، شبکه، Backup، clock | تست دسترسی read-only، Integrity و Audit timeline |
| Authentication | Limited Service | TBD — REQUIRES CAPACITY VALIDATION | ثبت تصمیم Recovery | قابلیت‌های محدود مصوب فعال و آزموده | Identity Provider/Store، rate limits، policy، ظرفیت | تست سناریوهای مجاز/ممنوع، لاگ و تأیید Owner |
| Authentication | Full Service | TBD — REQUIRES CAPACITY VALIDATION | ثبت تصمیم Recovery | تمام مسیرهای مصوب پس از Security و Dependency checks | کل زنجیره Identity، کلیدها، وابستگی‌ها و ظرفیت | تست مثبت/منفی، Integrity، Security و شواهد تأیید |
| Order Intake | Read-only | TBD — REQUIRES CAPACITY VALIDATION | ثبت تصمیم Recovery | مشاهده سفارش‌های بازیابی‌شده با صحت و scope تأییدشده | Order Store، Backup، Identity، schema | تطبیق شناسه/تعداد/روابط و تست read-only |
| Order Intake | Limited Service | TBD — REQUIRES CAPACITY VALIDATION | ثبت تصمیم Recovery | فقط دریافت/ثبت محدودِ ازپیش‌مجاز با idempotency و کنترل‌های لازم | Durable Storage، Queue، Identity، Product/Inventory policy | تست idempotency، عدم ایجاد سفارش تکراری و Audit |
| Order Intake | Full Service | TBD — REQUIRES CAPACITY VALIDATION | ثبت تصمیم Recovery | مسیر کامل سفارش پس از Integrity، Dependency و Reconciliation | تمام وابستگی‌های سفارش، ظرفیت و منابع مرجع | تست end-to-end کنترل‌شده و شواهد تطبیق |
| Commission | Read-only | TBD — REQUIRES CAPACITY VALIDATION | ثبت تصمیم Recovery | Ledger خواندنی و Integrity-checked | Ledger Store، Backup، کلیدها، Audit | تطبیق sequence، checksum و دسترسی read-only |
| Commission | Limited Service | TBD — REQUIRES CAPACITY VALIDATION | ثبت تصمیم Recovery | فقط عملیات محدودِ مصوب؛ بدون پرداخت/تسویه خودکار | Ledger، Attribution/Order evidence، Finance controls | تست محدودیت‌ها، عدم تغییر غیرمجاز و تطبیق |
| Commission | Full Service | TBD — REQUIRES CAPACITY VALIDATION | ثبت تصمیم Recovery | پردازش کامل پس از تطبیق و تأیید Finance/Governance | Ledger، Order/Payment evidence، Settlement و capacity | Reconciliation کامل، تست invariant و تأییدهای ثبت‌شده |

برای هر سطح، زمان واقعی، dependency wait، مدت Restore، مدت Validation و مدت انتظار تأیید جداگانه اندازه‌گیری شوند. ظرفیت‌سنجی باید بر اساس حجم داده، نرخ تغییر، throughput، زمان بازسازی index/queue، دسترسی کلید، شبکه و آزمون بازیابی انجام شود. تا آن زمان هیچ هدف عددی یا تحقق RTO ادعا نمی‌شود.

**پیش‌نیازهای مشترک:** Recovery Environment، Backup و زنجیره کامل، کلیدهای رمزنگاری، شبکه و هویت مجاز، ظرفیت، schema سازگار، Dependencyهای حیاتی، Runbook معتبر و افراد مجاز. کمبود شواهد یعنی «RTO اثبات‌نشده».

## AS-19 — Disaster Recovery Architecture

طرح Disaster Recovery باید شامل این مراحل باشد:

1. تشخیص حادثه و تعیین دامنه.
2. فعال‌سازی Incident Commander و ثبت زمان شروع Recovery.
3. جلوگیری از گسترش خرابی و حفظ شواهد.
4. تعیین آخرین نقطه داده معتبر و وضعیت عملیات نامشخص.
5. انتخاب Recovery Environment با بررسی استقلال و امنیت آن.
6. Restore داده و تنظیمات مجاز در محیط قرنطینه.
7. بررسی Integrity، زنجیره Backup، کلیدها و Tenant Scope.
8. تطبیق تراکنش‌ها و رویدادها با مرجع معتبر.
9. اجرای تست سلامت و تعیین سطح Read-only، Limited یا Full.
10. اخذ تأییدهای لازم مطابق ماتریس اختیار AS-25 پیش از اعطای Write Authority یا بازگشت عملیات مالی.
11. بازگشت مرحله‌ای سرویس و ثبت شواهد بازیابی.

**مرجع هماهنگ‌کننده Fencing:** از نظر معماری، صدور Epoch و Fencing Token باید در یک مرجع منطقی واحد و قابل‌ممیزی برای هر failure domain انجام شود؛ چند replica فیزیکی فقط در صورتی یک مرجع واحد محسوب می‌شوند که پروتکل quorum/consensus آن‌ها از صدور هم‌زمان دو نسل معتبر جلوگیری کند. مالکیت، membership، روش انتخاب رهبر، quorum و مرز failure domain باید پیش از انتخاب فناوری مستند شود.

**Quorum و قطع ارتباط:** اگر مرجع نتواند quorum معتبر را اثبات کند، یا عضو/Writer نتواند اعتبار lease/epoch جاری را بررسی کند، صدور یا تمدید Write Authority متوقف و سیستم Fail-Closed می‌شود. در partition شبکه، هیچ سمتِ فاقد quorum حق صدور Token یا نوشتن ندارد. وضعیت نامشخص هماهنگ‌کننده به معنی نبود مجوز نوشتن است، نه مجوز ادامه کار با Token cache شده.

**وابستگی فناوری:** الگوریتم consensus، datastore lease، fencing enforcement و توپولوژی quorum انتخاب زیرساختی‌اند و در V0.1 فناوری مشخصی تحمیل نمی‌شود. تا زمان انتخاب و آزمون failure/partition و اثبات تک‌مرجعی بودن، Write Authority و failover خودکار **NOT PROVEN** و ممنوع باقی می‌مانند.

انتقال به محیط جایگزین صرفاً با مشاهده عدم دسترسی محیط اصلی مجاز نیست. Incident Commander می‌تواند اقدامات مهار فنی برگشت‌پذیر و از پیش مجاز را هماهنگ کند؛ تصمیم‌های مالی و حاکمیتی از این اختیار مستثنا هستند.

## AS-20 — Failover & Failback Governance

**مرجع یگانه و صدور Token**

- برای هر failure domain و دامنه داده، مرجع منطقی واحدِ صادرکننده Epoch و Fencing Token تعریف شود. هرگز دو مرجع مستقل و هم‌زمان مجاز به صدور Token معتبر نباشند.
- تک‌مرجعی بودن باید با پروتکل quorum/consensus و رفتار partition اثبات شود؛ چند replica فقط در صورت عضویت در همان مرجع هماهنگ‌شده قابل قبول‌اند.
- Epoch عددی افزایشی و monotonic است؛ افزایش آن فقط پس از ثبت انتقال مالکیت در مرجع معتبر و اثبات fencing نسل قبلی انجام می‌شود. rollback یا reuse مقدار قدیمی ممنوع است.
- Token باید به failure domain، epoch، مالک/Writer، scope داده و مدت اعتبار محدود متصل باشد. تمدید فقط با اعتبار quorum و عدم وجود مالک رقیب مجاز است.
- هر Write باید Token جاری را به لایه‌ای ارائه کند که توان enforce و رد Token قدیمی را دارد. کنترل صرفاً در سطح برنامه یا بررسی محلی کافی نیست.
- Storage/Database یا لایه پذیرش باید Token قدیمی، Epoch پایین‌تر، Token منقضی، scope نامنطبق یا Token فاقد تأیید مرجع را رد و رخداد را Audit کند.
- در قطع ارتباط با هماهنگ‌کننده، Token cache شده پس از پایان اعتبار قابل استفاده نیست؛ اگر اعتبار قابل‌بررسی نباشد، Write متوقف می‌شود. ازدست‌رفتن quorum به Fail-Closed منجر می‌شود.
- اگر فناوری انتخابی نتواند fencing را در مرز واقعی نوشتن enforce کند، Write Authority جدید صادر نمی‌شود و failover در حالت Read-only/قرنطینه باقی می‌ماند.

**شرایط Failover**

1. Incident و دامنه خرابی ثبت شده باشد.
2. آخرین نقطه داده معتبر، وضعیت Replica و شکاف RPO اندازه‌گیری یا NOT PROVEN اعلام شود.
3. Writer قبلی با fencing قابل‌اثبات یا جداسازی قطعی و مستقل از نوشتن منع شده باشد.
4. مرجع هماهنگ‌کننده quorum معتبر داشته و Epoch جدید را به‌صورت یکتا ثبت کرده باشد.
5. Backup/Replica، Integrity و Tenant Scope اعتبارسنجی شده باشند.
6. شواهد رد درخواست‌های Token قدیمی در datastore/لایه enforce موجود باشد.
7. مجوز تغییر Write Authority طبق AS-25 اخذ شود؛ عملیات مالی به تأیید Finance Owner و مجوز حاکمیتی لازم نیاز دارد.

**شرایط Failback**

- محیط اصلی از نظر امنیت، نسخه، schema، داده و وابستگی‌ها ارزیابی شود.
- Writer فعال فعلی پیش از انتقال با fencing معتبر متوقف شود؛ نبود Writer رقیب باید با شواهد مستقل ثابت شود.
- داده‌ها با شناسه یکتا و ترتیب معتبر تطبیق داده شوند؛ مقصد ابتدا Read-only اعتبارسنجی شود.
- انتقال Write Authority تنها با quorum، Epoch بالاتر، Token جدید و ثبت شواهد رد Token قبلی مجاز است.
- Write Access فقط پس از Integrity، Reconciliation، آزمون سلامت و تأیید Service Owner و نقش مالی/حاکمیتی مربوط بازگردد.

**حالت نامطمئن:** هرگاه مرجع هماهنگ‌کننده، quorum، Epoch، Token، وضعیت Writer قبلی یا enforcement نامعلوم باشد، سیستم Fail-Closed و بدون Write باقی می‌ماند. دو Writer یا دو مرجع صادرکننده هم‌زمان مجاز نیستند. اثبات این invariant وابسته به فناوری انتخابی است؛ تا آزمون مستقل partition، quorum loss، stale token و failback، وضعیت عملیاتی **NOT PROVEN** است. هیچ Agent یا نقشی با حدس یا timeout به‌تنهایی Write Authority ایجاد یا جابه‌جا نمی‌کند.

## AS-21 — Backup Restore Validation

موفقیت Backup فقط با وجود فایل اثبات نمی‌شود. Restore ابتدا در محیط قرنطینه و جدا از Production انجام می‌شود و تنها پس از عبور از تمام کنترل‌های زیر می‌تواند برای Promote بررسی شود:

- مجوز Restore، درخواست‌کننده، Approver، هدف، دامنه و Tenant Scope پیش از شروع اعتبارسنجی شود.
- manifest و زنجیره Full/Incremental/Differential کامل و مرتب باشند.
- hash و امضای manifest در صورت استفاده معتبر باشند؛ عدم تطابق موجب قرنطینه می‌شود.
- کلید رمزنگاری از مسیر مجاز بازیابی و استفاده آن Audit شده باشد؛ وضعیت فعال/نسخه کلید و دسترسی مجاز بررسی شود.
- نسخه با Schema و نسخه نرم‌افزار هدف سازگار باشد.
- شمار رکوردها، sequenceها، روابط کلیدی و checksumهای سطح داده با manifest/مرجع قابل‌مقایسه باشند.
- Ledger، Payment و تراکنش‌ها با شناسه‌های مرجع تطبیق داده شوند.
- Tenant Scope در تمام artifactها و عملیات Restore ثابت و صحیح باشد.
- آزمون منفی cross-tenant موفق به دسترسی نشود؛ آزمون اشتباه بودن Tenant ID و حذف Tenant ID نیز رد شود.
- خروجی Restore تا پایان اعتبارسنجی به Production، صف زنده یا Provider خارجی متصل نشود.
- سرویس در سطح هدف قابل‌راه‌اندازی و آزمون باشد؛ راه‌اندازی process به‌تنهایی کافی نیست.

**کلید و مجوز:** نبود کلید، کلید ابطال‌شده بدون مسیر بازیابی مجاز، مجوز ناکافی یا تعارض Tenant Scope موجب توقف Restore می‌شود. دور زدن رمزنگاری یا کنترل دسترسی ممنوع است.

**Tenant controls:** درخواست Restore باید Tenant ID یا دامنه صریح و مجاز داشته باشد. در Restore تک‌Tenant، تمام رکوردها، objectها، eventها، queueها و evidenceها فقط به همان Tenant محدود شوند. Restore کل سامانه نیازمند مجوز و محیط اختصاصی است. اگر Storage/Backup جداسازی واقعی را پشتیبانی نکند، بازیابی مستقل Tenant **NOT SUPPORTED** است؛ اگر هنوز آزمون نشده، **NOT PROVEN**.

**معیار پذیرش:** hash زنجیره و artifact معتبر؛ schema سازگار؛ شمار و checksum مورد انتظار منطبق؛ شناسه‌های مالی قابل‌ردیابی؛ مجوز و وضعیت کلید معتبر؛ هیچ داده خارج از Tenant Scope بازیابی یا قابل‌دسترسی نباشد؛ گزارش آزمون شامل Backup ID، Restore ID، Tenant Scope، نقطه بازیابی، نتیجه، اختلاف‌ها، زمان و تأییدکننده باشد. هر شکست، آزمون را ناموفق می‌کند و Promote را ممنوع می‌سازد.

## AS-22 — Business Continuity Architecture

تداوم کسب‌وکار باید مشخص کند در زمان بحران کدام عملیات ادامه می‌یابند.

عملیات پیشنهادی در وضعیت محدود:

- ثبت درخواست مشتری از کانال مجاز
- نگهداری پیام‌ها
- ثبت Lead
- دسترسی Read-only به سفارش‌ها
- مشاهده وضعیت سفارش
- ثبت شواهد پرداخت بدون تأیید خودکار
- نگهداری رخدادهای لازم برای Attribution

عملیات ممنوع در وضعیت بحرانی:

- انتقال پول
- تغییر مستقیم Ledger
- تأیید پرداخت بدون شواهد معتبر
- محاسبه و پرداخت Settlement بر اساس داده ناسازگار
- تغییر قرارداد
- فعال‌سازی Agent بدون کنترل
- حذف شواهد حادثه

## AS-23 — Incident Management Integration

هر حادثه باید دارای موارد زیر باشد:

- Incident ID
- Severity
- Start Time
- Detection Time
- Affected Services
- Affected Tenants
- Business Impact
- Incident Commander
- Containment Actions
- Recovery Plan
- Evidence References
- Resolution Time
- Root Cause
- Follow-up Actions

چرخه Incident باید با Security Operations و Governance هماهنگ باشد.

## AS-24 — Incident Severity Classification

| سطح | تعریف |
|---|---|
| SEV-1 | اختلال گسترده، خسارت مالی جدی یا نقض امنیتی بحرانی |
| SEV-2 | اختلال جدی در قابلیت حیاتی یا چند Tenant |
| SEV-3 | اختلال محدود با راه‌حل موقت |
| SEV-4 | مشکل کم‌اثر یا غیرحیاتی |

طبقه‌بندی نهایی باید بر اساس اثر واقعی و ریسک باقی‌مانده انجام شود.

## AS-25 — Crisis Command & Decision Rights

در زمان بحران، اختیارها به شرح زیر تفکیک می‌شوند:

| نقش | مسئولیت و اختیار قابل‌واگذاری | محدودیت و تصمیم محفوظ |
|---|---|---|
| Incident Commander | هماهنگی پاسخ، تعیین شدت، فراخوانی نقش‌ها، ثبت timeline و هماهنگی مهار فنی برگشت‌پذیر از پیش مجاز | تأیید پرداخت، تغییر Ledger، Settlement، قرارداد یا اختیار Founder را ندارد |
| Service Owner | ارزیابی اثر سرویس، شواهد سلامت/وابستگی و اجرای Runbook مصوب | تغییر سیاست مالی، امنیتی یا حاکمیتی را تصویب نمی‌کند |
| Security Owner | مهار امنیتی، حفظ شواهد، بررسی compromise و پیشنهاد revoke/rotate | شواهد را حذف نمی‌کند و کنترل امنیتی را نادیده نمی‌گیرد |
| Finance Owner | تعیین مرجع تطبیق، بررسی UNKNOWN و تأیید نتیجه Reconciliation | اصلاح Ledger فقط از workflow مالی مجاز و با شواهد و تأییدهای مقرر |
| Founder | تصمیم‌های حاکمیتی محفوظ، تصویب استثناها و مجوزهای محفوظ طبق Governance | نبود پاسخ یا فوریت حادثه اختیار را به Agent یا نقش دیگر منتقل نمی‌کند |

**تفکیک تصمیم‌ها:** مهار فنی فوری، برگشت‌پذیر و از پیش مجاز می‌تواند توسط Incident Commander با Service/Security Owner هماهنگ شود. Failover فقط طبق AS-20 و مجوزهای مصوب انجام می‌شود. بازگشت Write Access مالی علاوه بر اعتبارسنجی فنی به تأیید Finance Owner و مجوز حاکمیتی لازم نیاز دارد. پرداخت، Refund، Commission، Settlement، تغییر قرارداد یا کاهش کنترل امنیتی نیازمند مسیر تخصصی و مجوز مستقل است؛ وضعیت Incident به‌تنهایی مجوز نیست. تصمیم‌های محفوظ Founder و استثناهای Governance فقط با تأیید صریح Founder معتبرند.

**Escalation و ثبت:** در SEV-1/SEV-2 یا رخداد مالی/امنیتی، Incident Commander باید Security و Finance Owner و Founder را از مسیر تماس مصوب مطلع کند. اگر Founder در دسترس نباشد، سیستم در حالت محدود/بدون Write حساس می‌ماند؛ سکوت به معنی تأیید نیست. پیشنهادها، تصمیم‌ها، ردها، تأییدکنندگان، timestampها، شواهد و مدت اعتبار در Incident Decision Log ثبت شوند.

هیچ نقش فنی یا Agent اختیارات محفوظ Founder را تصاحب نمی‌کند.

## AS-26 — Multi-Tenant Resilience

خرابی یک Tenant نباید باعث اختلال غیرضروری در Tenantهای دیگر شود.

1. Resource Quota مستقل.
2. Queue Isolation در صورت نیاز؛ هر پیام Tenant ID معتبر و غیرمبهم داشته باشد.
3. محدودیت پردازش هر Tenant.
4. جداسازی داده و Backup و ثبت Tenant Scope در manifest.
5. جلوگیری از Noisy Neighbor.
6. کنترل دسترسی Restore با بررسی Tenant ID در هر مرحله.
7. جلوگیری از بازیابی Tenant اشتباه با allowlist دامنه و کنترل منفی cross-tenant.
8. بازیابی مستقل Tenant فقط در صورت پشتیبانی واقعی معماری ذخیره‌سازی، Backup، کلیدها، روابط داده، Queue و ابزار Restore و آزمون آن مجاز است.

Tenant Scope باید در Backup، Restore، Queue Recovery و Recovery Evidence حفظ شود. شناسه Tenant باید در هر envelope رویداد، پیام صف، manifest، رکورد بازیابی و گزارش evidence وجود داشته باشد؛ فقدان، تغییر غیرمجاز یا تعارض شناسه موجب قرنطینه است. دسترسی به evidence نیز با همان Tenant Scope کنترل شود.

**آزمون‌ها و معیار پذیرش:**
- Restore یک Tenant با داده آزمایشی فقط همان Tenant را بازیابی کند.
- درخواست با Tenant ID اشتباه، حذف‌شده یا خارج از مجوز رد شود.
- خواندن رکورد، object، پیام صف یا evidence متعلق به Tenant دیگر رد و Audit شود.
- Queue replay پیام Tenant A را در context Tenant B پردازش نکند.
- تعداد رکوردها، checksumها، sequenceها و روابط parent/child با manifest و منبع مرجع مقایسه شوند.
- مالکیت رکوردها و پیوندها پس از Restore تغییر نکند؛ هر orphan یا cross-reference نامعتبر مانع پذیرش است.
- manifest، گزارش Restore و Audit Log Tenant Scope یکسان و قابل‌ردیابی نشان دهند.
- گزارش آزمون منفی، نتیجه رد دسترسی، زمان، ابزار، نسخه و تأییدکننده حفظ شود.

بازیابی مستقل Tenant از بازیابی کامل Platform جداست. وابستگی‌های مشترک مانند Identity، KMS، schema registry، shared queue، object store و control plane باید در طرح بازیابی Tenant ذکر شوند. اگر فناوری انتخابی از بازیابی مستقل پشتیبانی نکند، قابلیت **NOT SUPPORTED**؛ اگر پشتیبانی محتمل ولی آزمون/شواهد موجود نباشد، **NOT PROVEN** اعلام شود. هیچ آزمون موفقی تا وجود گزارش واقعی آزمون ادعا نشود.

## AS-27 — AI & Agent Resilience

در صورت اختلال AI:

- Agent باید به حالت محدود یا خاموش منتقل شود.
- عملیات غیرهوشمند مجاز باید ادامه یابد.
- پاسخ تولیدشده نامطمئن نباید خودکار ارسال شود.
- Retry درخواست مدل باید کنترل‌شده باشد.
- هزینه Retry باید محدود شود.
- Model Fallback فقط با Provider و Model مجاز انجام شود.
- Prompt و Tool Policy نباید در بحران دور زده شوند.

Fallback به مدل دیگر نیازمند بررسی Capability، Privacy، Cost و Policy است.

## AS-28 — External Provider Resilience

برای Providerهای خارجی:

- Health Check
- Timeout
- Circuit Breaker
- Rate Limit Handling
- Retry
- Provider Status Monitoring
- Credential Expiration Detection
- Fallback Governance
- Reconciliation

باید تعریف شود.

اگر Provider پرداخت یا پیام‌رسانی دچار اختلال شود، INFINYX نباید نتیجه نامشخص را به‌عنوان موفقیت ثبت کند.

## AS-29 — Security Incident Recovery

در رخداد امنیتی، بازیابی باید با کنترل‌های زیر انجام شود:

1. مهار دسترسی مهاجم.
2. حفظ شواهد.
3. شناسایی دامنه افشا.
4. ابطال Credentialهای مشکوک.
5. بررسی Integrity داده‌ها.
6. بازیابی از نسخه معتبر.
7. بررسی احتمال ماندگاری دسترسی مخرب.
8. اعتبارسنجی محیط قبل از بازگشت سرویس.
9. ثبت گزارش Incident.
10. پیگیری اقدامات اصلاحی.

Restore از Backup آلوده یا دست‌کاری‌شده ممنوع است.

## AS-30 — Operational Runbooks

برای عملیات حیاتی باید Runbook وجود داشته باشد.

حداقل Runbookها:

- Database Failure
- Storage Failure
- Queue Failure
- AI Provider Outage
- Payment Provider Outage
- Authentication Failure
- Tenant Data Recovery
- Backup Restore
- Disaster Recovery
- Security Incident
- Ledger Reconciliation
- Service Failback

هر Runbook باید شامل Preconditions، Authorization، Steps، Validation، Rollback و Escalation باشد.

## AS-31 — Resilience Testing & Exercises

آزمون‌های تاب‌آوری:

- Backup Restore Test
- Database Recovery Test
- Queue Replay Test
- Provider Outage Simulation
- Network Failure Simulation
- Application Crash Recovery
- Tenant Isolation Recovery Test
- Disaster Recovery Exercise
- Security Recovery Exercise
- Ledger Reconciliation Test

آزمون مخرب در محیط Production بدون مجوز مستقل ممنوع است.

## AS-32 — Chaos Engineering Governance

Chaos Engineering در آینده می‌تواند برای سنجش تاب‌آوری استفاده شود.

محدودیت‌ها:

- ابتدا فقط محیط آزمایشی.
- محدوده خرابی از پیش تعریف‌شده.
- Kill Switch مستقل.
- پایش و کنترل اثر آزمایش.
- توقف خودکار در عبور از آستانه ریسک.
- ثبت کامل آزمایش.
- عدم اجرای آزمایش روی Ledger، پرداخت واقعی یا داده مشتری بدون مجوز و محیط کنترل‌شده.

Chaos Engineering جایگزین آزمون‌های معمول Recovery نیست.

## AS-33 — Observability & Recovery Evidence

شواهد عملیاتی باید شامل موارد زیر باشند:

- Service Health
- Error Rate
- Latency
- Queue Depth
- Database Health
- Backup Status
- Restore Result
- Recovery Timeline
- Failover Events
- Failback Events
- Data Reconciliation Result
- Incident Timeline

تمام شواهد باید با Incident ID، Service ID و نسخه مربوطه قابل‌ردیابی باشند.

## AS-34 — Recovery Data Reconciliation

پس از بازیابی، داده‌های حساس باید تطبیق داده شوند.

**سلسله‌مراتب منابع مرجع:** (۱) رویداد/تراکنش پایدار و قابل‌ممیزی در سامانه مرجع همان دامنه؛ (۲) شواهد مستقل خارجی مانند Provider یا بانک برای واقعیت رخداد بیرونی؛ (۳) دفتر داخلی/ledger برای ثبت و محاسبه داخلی؛ (۴) گزارش‌ها، Snapshotها و Analytics مشتق‌شده صرفاً برای تحلیل و هرگز به‌تنهایی مرجع نهایی مالی نیستند. Order Store مرجع وضعیت داخلی سفارش است؛ Payment Provider evidence واقعیت پاسخ Provider را نشان می‌دهد و Payment Evidence داخلی باید همان پاسخ را با provenance ثبت کند؛ Commission Ledger مرجع ثبت داخلی Commission است؛ Settlement باید با گزارش Provider/بانک و رکورد داخلی تطبیق شود. هیچ منبع واحدی برای همه واقعیت‌ها مرجع مطلق نیست.

**تعارض منابع:** تعارض بین Provider و Ledger یا دو شاهد معتبر، وضعیت DISPUTED و RECONCILIATION_REQUIRED می‌گیرد. Finance Owner پرونده‌ای با شناسه‌ها، مبلغ/واحد، زمان، Tenant، منبع، نسخه و شواهد می‌سازد؛ بررسی انسانی مستقل و در صورت لزوم تأیید Governance لازم است. تا تعیین نتیجه، مورد باز می‌ماند و هیچ موفقیت/شکست یا اصلاح خودکار فرض نمی‌شود.

**شناسه‌های همبستگی:** Order ID، Payment ID و Provider Reference، Refund ID، Commission Entry ID، Settlement ID، Tenant ID، Event ID، Idempotency Key و Correlation ID در صورت ارتباط حفظ شوند. رابطه parent/child، currency، amount، source و provenance هر شناسه قابل‌ردیابی باشد.

**وضعیت تراکنش:** فقط مقادیر زیر استفاده شوند:
- **CONFIRMED:** نتیجه با منبع مرجع و شواهد پایدار سازگار و تأیید شده است.
- **REJECTED:** رد قطعی با شاهد معتبر مرجع ثبت شده است.
- **UNKNOWN:** نتیجه هنوز قابل اثبات نیست؛ نه موفق و نه ناموفق.
- **DISPUTED:** دو یا چند شاهد معتبر با هم تعارض دارند.
- **RECONCILIATION_REQUIRED:** برای تعیین وضعیت یا رفع اختلاف، تطبیق لازم است.

انتقال وضعیت باید append-only و همراه actor، timestamp، منبع، دلیل، شناسه‌های correlation و شواهد باشد. UNKNOWN و DISPUTED با timeout یا گذشت زمان به CONFIRMED/REJECTED تبدیل نمی‌شوند.

**ترتیب، تکرار و تأخیر:** رویدادها بر اساس sequence معتبر دامنه و زمان ثبت پایدار مرتب شوند؛ زمان دریافت به‌تنهایی مرجع ترتیب نیست. رویداد تکراری با همان Event/Idempotency ID بدون اثر مجدد شناخته شود. رویداد دیررس، gap یا تعارض sequence علامت‌گذاری و قرنطینه شود؛ ترتیب حدسی ممنوع است.

دامنه‌های ضروری: Orders، Payments، Refunds، Inventory Reservations، Attribution، Commission، Settlements و Customer Messages.

**رسیدگی انسانی و اصلاح:** اختلاف با شناسه، مبلغ/واحد، Tenant، منابع مقایسه‌شده، زمان، نوع اختلاف و شواهد ثبت شود. Finance Owner مسئول triage و تعیین نتیجه پیشنهادی است؛ موارد پرریسک یا اختلاف Provider و دفتر داخلی به تأیید مستقل و Escalation نیاز دارند. اصلاح Ledger فقط از workflow مجاز، با ثبت before/after، دلیل، actor، approver، correlation IDs و Audit Event مستقل انجام می‌شود. اصلاح باید به‌صورت entry جبرانی/اصلاحی قابل‌ردیابی باشد؛ حذف، بازنویسی تاریخچه یا تغییر خاموش Ledger ممنوع است.

**معیار پذیرش:** تمام اقلام یکی از وضعیت‌های فوق را داشته باشند؛ هر اختلاف باز مالک، evidence و اقدام بعدی داشته باشد؛ هیچ مورد مالی با حدس یا تغییر خاموش بسته نشود.

## AS-35 — Cost & Resource Governance

تاب‌آوری باید با محدودیت منابع و هزینه سازگار باشد.

کنترل‌ها:

- Backup Cost
- Storage Retention Cost
- Replication Cost
- Recovery Infrastructure Cost
- Provider Failover Cost
- AI Retry Cost
- Queue Backlog Cost
- Emergency Capacity

برای V0.1، معماری باید از پیچیدگی و هزینه غیرضروری مانند Multi-Region Active-Active یا زیرساخت‌های بسیار گران جلوگیری کند، مگر اینکه نیاز واقعی و توجیه اقتصادی وجود داشته باشد.

## AS-36 — V0.1 Scope

محدوده اولیه:

1. تعریف Criticality برای سرویس‌های اصلی.
2. ثبت وابستگی‌های حیاتی.
3. Backup منظم پایگاه داده.
4. Backup امن اسناد و شواهد ضروری.
5. تعریف RPO و RTO اولیه.
6. آزمون واقعی Restore.
7. ثبت Incident و وضعیت سرویس.
8. Runbook خرابی Database و Provider.
9. جلوگیری از Retry و Replay تکراری عملیات حساس.
10. محدودسازی Agent در زمان اختلال.
11. حفظ داده‌های سفارش و Commission.
12. گزارش وضعیت Backup و Recovery.

**خارج از V0.1:**

- Multi-Region Active-Active
- Autonomous Disaster Recovery
- Failover خودکار برای عملیات مالی
- Chaos Engineering در Production
- زیرساخت پیچیده چندابری
- پیش‌بینی خودکار بحران با AI
- بازیابی کاملاً خودکار Ledger
- Self-Healing بدون کنترل انسانی

## AS-37 — Testing & Acceptance Criteria

| حوزه | معیار پذیرش |
|---|---|
| Backup | نسخه پشتیبان معتبر و قابل‌شناسایی باشد |
| Restore | بازیابی با موفقیت آزموده شود |
| Integrity | داده بازیابی‌شده از نظر Integrity بررسی شود |
| RPO | میزان داده ازدست‌رفته قابل‌اندازه‌گیری باشد |
| RTO | زمان بازیابی ثبت و با هدف مقایسه شود |
| Retry | عملیات حساس دوباره اعمال نشود |
| Queue | پیام‌های شکست‌خورده قابل‌ردیابی باشند |
| Tenant Isolation | بازیابی Tenant موجب افشای داده Tenant دیگر نشود |
| AI Failure | اختلال Provider باعث اجرای غیرمجاز Agent نشود |
| Financial Recovery | Ledger پس از بازیابی قابل‌تطبیق باشد |
| Incident | تاریخچه حادثه و تصمیم‌ها حفظ شود |
| Failback | بازگشت به محیط اصلی بدون حذف یا تکرار تراکنش انجام شود |

آزمون‌ها باید شامل شرایط عادی، خطا، مرزی، بازیابی و امنیتی باشند.

## AS-38 — Architectural Invariants

قواعد ثابت:

1. Backup بدون آزمون Restore اثبات‌کننده قابلیت بازیابی نیست.
2. Replication جایگزین Backup مستقل نیست.
3. Recovery بدون بررسی Integrity کامل محسوب نمی‌شود.
4. عملیات مالی حساس نباید با وضعیت داده نامشخص ادامه یابد.
5. Retry عملیات غیرIdempotent بدون کنترل تکرار ممنوع است.
6. Failover نباید باعث Split-Brain شود.
7. Tenant Isolation در Backup و Restore الزامی است.
8. Agent در زمان اختلال نباید Policy را دور بزند.
9. شواهد Incident باید حفظ شوند.
10. بازیابی داده نباید سابقه Audit را بازنویسی کند.
11. Trust Status به‌تنهایی مجوز Failover یا عملیات مالی نیست.
12. بازیابی خودکار نباید اختیارات محفوظ Founder را نقض کند.
13. موفقیت سرویس به معنی صحت تمام داده‌های آن نیست.
14. عملیات بازیابی باید قابل‌ممیزی و تکرارپذیر باشد.

## AS-39 — Definition of Completion

این معماری زمانی از نظر طراحی کامل تلقی می‌شود که:

- طبقه‌بندی Criticality سرویس‌ها مشخص باشد.
- SLI، SLO، RPO و RTO تعریف شده باشند.
- Failure Domain و Dependency Mapping مشخص باشند.
- سیاست Backup و Restore تعریف شده باشد.
- چرخه Disaster Recovery و Failover روشن باشد.
- تداوم کسب‌وکار در حالت محدود مشخص شده باشد.
- مسئولیت‌ها و اختیارهای بحران تفکیک شده باشند.
- بازیابی Tenant و داده‌های مالی ضابطه‌مند باشد.
- ارتباط با Incident، Security، Trust و Governance مشخص باشد.
- آزمون‌ها و Invariants تعریف شده باشند.
- محدوده V0.1 از قابلیت‌های آینده جدا شده باشد.

## Traceability Matrix — R0.1.2

| Finding ID | Original Section | Updated Section | Exact Change Summary | Acceptance Criteria | Required Evidence | Remaining Dependency | Status |
|---|---|---|---|---|---|---|---|
| AS-F01 | AS-14, AS-17 | AS-14, AS-17, AS-11 | Defined request/acceptance/pending/durable boundaries, durable evidence, timeout UNKNOWN handling, no financial success before durable commit, measured-vs-target RPO | Durable commit independently evidenced; no unsupported durability/RPO claim | Commit metadata, datastore durability configuration, replication evidence, recovery comparison and test report | Storage/replication technology and failure tests not supplied | PARTIALLY RESOLVED |
| AS-F03 | AS-20 | AS-19, AS-20 | Single logical fencing authority, monotonic epoch, quorum, stale-token rejection, fail-closed on quorum loss, failover/failback proof gates | No concurrent valid writer or token issuer; stale writer rejected | Consensus/quorum design, fencing enforcement tests, partition and stale-token test results | Infrastructure and enforcement point not selected or tested | NOT PROVEN |
| AS-F04 | AS-15, AS-16, AS-21 | AS-15, AS-16, AS-21 | Separated backup/production boundaries and roles; key lifecycle, restore authorization, chain integrity, quarantine and evidence | Restore blocked unless integrity, key, authorization and tenant checks pass | IAM/RBAC policy, KMS lifecycle evidence, immutable retention test, restore test and audit records | KMS/Storage capabilities and operational tests absent | PARTIALLY RESOLVED |
| AS-F05 | AS-11, AS-12, AS-34 | AS-11, AS-12, AS-34 | Defined financial states, source hierarchy by domain, conflict workflow, correlation IDs, ordering and controlled compensating entries | No unresolved discrepancy closed without evidence; no silent ledger mutation | Provider/bank statements, internal durable records, reconciliation case and approved audit trail | Final domain-specific source contracts and human workflow evidence | PARTIALLY RESOLVED |
| AS-F07 | AS-05, AS-06 | AS-05, AS-06 | Defined SLI numerator/denominator, sources, windows, reproducibility, Error Budget formula and visible raw/adjusted maintenance reporting | Metrics reproducible from retained raw events and versioned definitions | Telemetry schema, query/version, raw event samples, calculation report and governance approvals | Service-specific thresholds and telemetry implementation not validated | PARTIALLY RESOLVED |
| AS-F08 | AS-21, AS-26 | AS-21, AS-26 | Explicit tenant scope through backup, queue, restore and evidence; negative cross-tenant tests; independent-vs-platform recovery distinction | No cross-tenant disclosure, reassignment or data mixing | Tenant-scoped manifests, access-denial test results, record/checksum/relationship comparisons | Storage, queue, KMS and restore tooling support not demonstrated | NOT PROVEN |
| AS-N01 | AS-19, AS-20 | AS-19, AS-20 | Defined single logical coordinator, quorum and partition behavior, epoch validity and fail-closed rule | At most one valid authority; no write without quorum and enforceable current token | Consensus evidence, quorum-loss tests, epoch monotonicity and stale-token rejection tests | Coordinator technology and datastore fencing enforcement not selected | NOT PROVEN |
| AS-N02 | AS-18 | AS-18 | Added per-service matrix for Authentication, Order Intake and Commission across Read-only, Limited and Full; no invented numeric targets | Each RTO set only after capacity validation with start/end and acceptance evidence | Capacity model, measured restore/recovery exercises, dependency timing and owner sign-off | Capacity and recovery exercise data absent; all targets TBD | NOT PROVEN |
| AS-N03 | AS-05, AS-06 | AS-05, AS-06 | Defined planned vs emergency maintenance, independent exception approval, duration/extension controls and dual raw/adjusted reporting | Maintenance cannot hide incidents; each exception/extension independently approved and visible | Maintenance record, customer impact report, approval record, raw and adjusted SLO report | Governance approver role and workflow need operational establishment | PARTIALLY RESOLVED |

**Interpretation:** Status describes architectural treatment in this document, not production capability. PARTIALLY RESOLVED means the design rule is clarified but required implementation or independent evidence remains. NOT PROVEN means the acceptance invariant cannot be established from available repository evidence. No row constitutes operational approval.

## Architectural Dependencies

این سند باید با بخش‌های زیر هماهنگ شود:

- AQ — Platform Governance Intelligence
- AR — Platform Trust, Assurance, Verification & Evidence
- AL — Legal & Compliance
- AM — Business Intelligence
- AN — AI Platform
- AO — Autonomous Business Operations
- AP — Workflow Intelligence
- Commission Architecture
- Order Architecture
- Integration Architecture
- Security Operations
- Data Governance
- Audit & Observability
- Deployment & Release Architecture

## R0.1.1 Review Traceability

| Finding | Sections updated | Required proof / acceptance |
|---|---|---|
| AS-F01 | AS-14, AS-17 | Durable Commit boundary, unknown outcome handling, measured RPO evidence |
| AS-F02 | AS-05, AS-18 | Explicit recovery levels and timestamped start/end criteria |
| AS-F03 | AS-19, AS-20 | Enforced fencing, single writer, authority transition and failback checks |
| AS-F04 | AS-15, AS-16, AS-21 | Backup chain, key custody, isolated restore and integrity criteria |
| AS-F05 | AS-11, AS-12, AS-34 | Correlation, ordering, UNKNOWN state and controlled human reconciliation |
| AS-F06 | AS-19, AS-25 | Decision-rights matrix, escalation and reserved Founder authority |
| AS-F07 | AS-05, AS-06 | SLI sources, windows, exclusions and error-budget thresholds |
| AS-F08 | AS-21, AS-26 | Tenant-scoped manifests, restore controls and negative isolation tests |

These are architectural requirements and acceptance criteria only. They do not prove implementation, deployed controls, successful exercises, or operational capability.

## Registration & Review Status

- Registration: REGISTERED only after verified GitHub commit and successful read-back.
- R0.1.2 Technical Finding Status: see Traceability Matrix; infrastructure-dependent guarantees remain NOT PROVEN.
- Technical Review: PENDING until an evidence-based read-only review is completed.
- Founder Approval: PENDING.
- Operational Authorization: NOT GRANTED.
- Architecture Status: ARCHITECTURE DRAFT — NOT APPROVED.

This document is an independent mission. Registering or reviewing AS does not release the HOLD on AR and does not constitute final architecture approval.
