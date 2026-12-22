exports.shorthands = undefined;

/**
 * Publishes the founder-approved simple V1 buyer-deposit model.
 *
 * The 7% buyer deposit is RINOVYX revenue immediately after manual payment
 * verification. It is not seller commission and is not held for delivery.
 * Historical policy versions and seller acceptances remain immutable.
 *
 * Financial ledger recognition/refund semantics are handled by a separate
 * reviewed forward migration; this migration only publishes the new terms.
 */
exports.up = pgm => pgm.sql(`
  INSERT INTO public.rinovyx_deposit_contract_versions
    (contract_version, contract_snapshot, contract_sha256, active_from)
  VALUES (
    'rinovyx-seller-deposit-immediate-v1',
    $terms$RINOVYX — شرایط ساده بیعانه خرید نسخه اول
نسخه سیاست: rinovyx-buyer-deposit-immediate-revenue-v1
تاریخ تصویب: 2026-12-23 (UTC)

۱. بیعانه خرید
خریدار هنگام ثبت خرید، بیعانه‌ای برابر ۷٪ مبلغ مبنای کالا را به حساب معرفی‌شده RINOVYX می‌پردازد. پس از دریافت و تأیید پرداخت، این مبلغ همان موقع درآمد RINOVYX است؛ برای تحویل کالا یا پایان مهلت دیگری منتظر نمی‌ماند.

۲. باقی مبلغ کالا
۹۳٪ باقی‌مانده مبلغ کالا مستقیماً بین خریدار و فروشنده پرداخت می‌شود و از حساب RINOVYX عبور نمی‌کند. بیعانه ۷٪ کمیسیون فروشنده نیست و تحت این مدل از فروشنده کمیسیون جداگانه‌ای برای همان سفارش دریافت نمی‌شود.

۳. توافق خریدار و فروشنده
خریدار و فروشنده خودشان درباره کالا، قیمت، روش و زمان تحویل، بررسی کالا و شرایط مرجوعی توافق می‌کنند. RINOVYX برای همه فروشگاه‌ها مهلت یکسان تحویل یا مرجوعی تعیین نمی‌کند و وارد توافق یا اختلاف عادی آن‌ها نمی‌شود.

۴. بازگشت بیعانه
اگر کالا واقعاً به فروشنده مرجوع شود و فروشنده دریافت کالای مرجوعی را تأیید کند، RINOVYX بیعانه ۷٪ را به خریدار بازمی‌گرداند. در نسخه اول، تأیید و اجرای بازپرداخت به‌صورت دستی و ثبت‌شده انجام می‌شود.

۵. نقش RINOVYX
RINOVYX بستر فروشگاه و سفارش را فراهم می‌کند و خریدار و فروشنده را به یکدیگر معرفی می‌کند. RINOVYX کیفیت کالا را کارشناسی یا اختلاف عادی خریدار و فروشنده را داوری نمی‌کند.

۶. ثبت و تأیید پرداخت
در نسخه اول، پرداخت بیعانه به‌صورت دستی بررسی و تأیید می‌شود. ثبت رسید یا اعلام خریدار به‌تنهایی به معنی تأیید دریافت وجه نیست. این شرایط به‌تنهایی مجوز فعال‌سازی پرداخت واقعی یا انتقال خودکار وجه نیست.

با پذیرش این نسخه، فروشنده اعلام می‌کند متن بالا را مشاهده کرده و شرایط بیعانه و بازپرداخت RINOVYX V1 را می‌پذیرد.
$terms$,
    '322047a9aa94a331719a53303f8d4526500df899ddbb7e8d69c65a81cefdfdcc',
    clock_timestamp()
  );

  INSERT INTO public.rinovyx_commission_policy_versions
    (policy_version, title, terms_digest, effective_at)
  VALUES (
    'rinovyx-buyer-deposit-immediate-revenue-v1',
    'RINOVYX V1 simple 7 percent buyer deposit and seller-buyer agreement',
    '322047a9aa94a331719a53303f8d4526500df899ddbb7e8d69c65a81cefdfdcc',
    clock_timestamp()
  );

  INSERT INTO public.rinovyx_commission_category_rates
    (policy_version, category_code, rate_bps)
  VALUES
    ('rinovyx-buyer-deposit-immediate-revenue-v1', 'apparel_bags_shoes', 700),
    ('rinovyx-buyer-deposit-immediate-revenue-v1', 'jewelry_accessories', 700),
    ('rinovyx-buyer-deposit-immediate-revenue-v1', 'home_kitchen_decor', 700),
    ('rinovyx-buyer-deposit-immediate-revenue-v1', 'handicrafts_art', 700),
    ('rinovyx-buyer-deposit-immediate-revenue-v1', 'beauty_personal_care', 700),
    ('rinovyx-buyer-deposit-immediate-revenue-v1', 'food_grocery', 700),
    ('rinovyx-buyer-deposit-immediate-revenue-v1', 'toys_children', 700),
    ('rinovyx-buyer-deposit-immediate-revenue-v1', 'books_stationery', 700);
`);

exports.down = () => {
  throw new Error(
    'Migration 149 is forward-only: seller acceptances and policy references are immutable. Publish a reviewed successor policy instead.'
  );
};
