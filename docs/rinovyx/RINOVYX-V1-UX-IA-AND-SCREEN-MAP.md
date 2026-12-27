# RINOVYX V1 — UX Information Architecture & Screen Map

**Artifact:** UX/UI design workstream, deliverable 01  
**Status:** Design baseline v0.1 — ready for review, not a claim of implementation  
**Branch:** `feat/rinovyx-seller-uiux-lilac-20261226`  
**Tracking:** GitHub issue #378; visual foundation PR #377  
**Date:** 2026-12-26

## 1. Product design objective

Design a Persian-first, RTL marketplace for small and home-based businesses. The experience must let a seller publish products and share a store link with minimal effort, while buyers can discover products, understand the RINOVYX fee, register an order, and then coordinate directly with the seller.

The design must feel friendly and trustworthy rather than like enterprise accounting software. Mobile is the primary design target; desktop is a responsive extension, not a separate product.

## 2. V1 scope boundary

### In scope
- Public landing / entry
- Marketplace discovery and category browsing
- Product detail and seller's public store
- Seller onboarding and store setup
- Seller dashboard and product management
- Order list and order detail/status
- Buyer order registration and fee-payment guidance/recording UI
- Buyer account area: orders, saved products, wallet/fee records where supported by existing product behavior
- RINA marketing assistant entry and conversation/workspace
- Help and order-support information screens

### Explicitly out of scope for V1 design
- Buyer AI assistant
- Seller AI assistant
- Online payment gateway or escrow experience
- RINOVYX-controlled shipping, delivery deadlines, or dispute arbitration
- Any new payment, commission, permission, API, or database behavior invented by design

## 3. Role-based information architecture

### Public / shared
1. خانه و معرفی بازارچه
2. بازارچه
   - جست‌وجو
   - دسته‌بندی‌ها
   - فهرست محصولات
   - جزئیات محصول
   - صفحه فروشگاه فروشنده
3. راهنمای شروع و پرسش‌های پرتکرار
4. ورود / ثبت‌نام (use the existing authentication contract)

### Buyer
1. خلاصه حساب خریدار
2. سفارش‌های من
   - جزئیات سفارش
   - وضعیت سفارش
   - اطلاعات ارتباطی آزادشده پس از ثبت/تأیید پرداخت کارمزد
3. علاقه‌مندی‌ها
4. سوابق کارمزد / کیف پول، فقط مطابق قابلیت واقعی موجود
5. پشتیبانی و راهنمای سفارش

### Seller
1. شروع سریع فروشندگی
2. ساخت / تکمیل فروشگاه
3. نمای کلی پنل فروشنده
4. محصولات
   - فهرست محصولات
   - افزودن محصول
   - ویرایش محصول
   - وضعیت انتشار / موجودی
5. سفارش‌ها
   - فهرست سفارش‌ها
   - جزئیات سفارش
   - پذیرش سفارش و مشاهده اطلاعات مجاز
6. درآمد و تسویه
   - گزارش کارمزد RINOVYX
   - اطلاعات تسویه، فقط مطابق مدل مالی مصوب و داده‌های واقعی
7. ابزارهای بازاریابی RINA

### RINA (V1 only)
1. معرفی کوتاه و روشن قابلیت‌ها
2. شروع گفتگو
3. انتخاب هدف بازاریابی
4. دریافت اطلاعات لازم از فروشنده
5. نمایش خروجی / پیشنهادهای بازاریابی
6. تاریخچه یا ذخیره خروجی، فقط اگر در محصول واقعاً پشتیبانی می‌شود

## 4. Critical user journeys

### Journey A — First-time seller
ورود به سایت → انتخاب «شروع فروش» → ورود/ثبت‌نام → تکمیل حداقل اطلاعات فروشگاه → افزودن اولین محصول و تصویر → پیش‌نمایش فروشگاه → انتشار → دریافت لینک فروشگاه و راهنمای اشتراک‌گذاری.

Design requirement: each step has one primary action, plain Persian helper text, visible progress, and a clear way to resume. Do not ask for optional business details before the seller can publish the minimum viable store.

### Journey B — Seller manages an order
ورود به پنل → مشاهده سفارش جدید → بازکردن جزئیات → بررسی خلاصه سفارش → پذیرش یا رد طبق رفتار موجود سیستم → مشاهده اطلاعات تماس مجاز → هماهنگی مستقیم با خریدار.

Design requirement: distinguish new, awaiting seller response, accepted, cancelled, and completed states only where the backend supports them. Never invent a status or action that has no API/workflow backing.

### Journey C — Buyer discovers and orders
ورود به بازارچه → جست‌وجو/دسته‌بندی → مشاهده محصول → بررسی قیمت، توضیحات و شهر فروشنده → انتخاب خرید → مشاهده توضیح شفاف کارمزد RINOVYX و مبلغ آن → ثبت سفارش و طی‌کردن فرایند ثبت/تأیید کارمزد موجود → مشاهده اطلاعات ارتباطی مجاز و ادامه هماهنگی با فروشنده.

Design requirement: before the required payment/record is confirmed, show only the seller's city/location and do not expose phone or exact address. After the system confirms the required step, show only the order-specific contact details permitted by the approved product rules.

### Journey D — Seller uses RINA
پنل فروشنده → انتخاب «رینا» → انتخاب هدف (مثلاً بهترکردن معرفی محصول یا آماده‌کردن محتوای تبلیغاتی) → پاسخ به پرسش‌های کوتاه → مشاهده خروجی → کپی/استفاده از خروجی.

Design requirement: clearly state what RINA can do; avoid implying automatic ad publishing, guaranteed sales, or capabilities not implemented.

## 5. Screen inventory and design priority

| Priority | Screen / template | Key states to design |
|---|---|---|
| P0 | Marketplace home | loading, populated, empty search, error |
| P0 | Product detail | available, unavailable, incomplete seller data |
| P0 | Seller public store | populated, no products, unavailable |
| P0 | Seller onboarding | start, validation error, saved progress, complete |
| P0 | Seller dashboard | first-time empty, active store, attention needed |
| P0 | Add/edit product | empty form, validation, image selected, saving, saved |
| P0 | Seller order list | no orders, new order, mixed statuses |
| P0 | Seller order detail | pending response, accepted, cancelled/closed as supported |
| P0 | Buyer order registration | fee explanation, calculation, submission, pending confirmation, confirmed |
| P0 | Buyer order detail | status, permitted contact visibility, next step |
| P1 | Buyer saved items | empty, populated |
| P1 | Buyer fee / wallet history | empty, populated, loading/error |
| P1 | RINA workspace | welcome, input collection, generating, result, failure |
| P1 | Help / order support | topic list, detail, contact/help state |
| P2 | Platform administration pages | review separately; not part of primary buyer/seller journeys |

P0 screens are the first hi-fi design tranche. P1 follows after the primary journeys are reviewed. P2 requires a separate operator/admin scope review.

## 6. Global visual and interaction system

### Color direction
- Canvas: medium lilac, visibly lilac at first glance; not white, near-white or dark.
- Surface: lighter lilac tonal layers; pure white is a small inset accent only and must not dominate.
- Primary text: deep purple; headings use a stronger aubergine purple.
- Secondary text: muted purple with sufficient contrast.
- Accent: electric pink for selected highlights, key badges, focus and limited decorative glow.
- Primary action: violet-to-magenta/pink treatment, with readable label contrast.
- Prohibited in product UI: dark page/card/panel backgrounds, green, gold, bright cyan and turquoise.

Approved working tokens (supersede the earlier near-white proposal):
- Canvas: `#CDB9EE`
- Canvas-soft: `#DCCCF4`
- Surface: `#E9DDF8`
- Surface-raised: `#F1E9FB`
- Text-primary: `#43206F`
- Text-strong: `#321052`
- Text-secondary: `#684B8C`
- Border: `#B49AD9`
- Violet: `#7136B5`
- Magenta: `#C026D3`
- Electric-pink: `#F044A5`

These are the current approved design tokens. Validate contrast and actual rendered appearance on every screen before final visual sign-off.

### Typography and layout
- Persian-first type system with legible Persian font fallback.
- RTL layout throughout; numbers, prices, phone numbers and Latin brand names must be directionally isolated where needed.
- Mobile-first spacing and touch targets; avoid dense tables on narrow screens.
- Use short, conversational Persian labels and one clear primary CTA per screen.
- Provide visible focus, disabled, loading, empty, success and error states.

### Components to standardize
Buttons; text fields; search; category chips; product cards; seller/store header; status labels; price/fee breakdown; step/progress indicator; empty states; confirmation dialog; toast/inline feedback; mobile bottom navigation; desktop sidebar/navigation; image upload and preview; order timeline.

## 7. Content rules for trust and clarity

- Explain the RINOVYX fee before the buyer commits; show the calculation as a clear amount, not hidden fine print.
- The approved commission rule is a fixed 7% across all current and future product categories. UI must display the actual calculation returned/used by the system; never hardcode a conflicting amount in client-only design logic.
- The seller and buyer agree directly on the product price collection, delivery method and timing. RINOVYX does not promise to manage delivery.
- Do not display seller phone or exact address before the order's required fee/payment confirmation. Display city/location only before that point.
- After confirmation, reveal only the contact details authorized for that specific order.
- Use the seller-facing financial label «درآمد و تسویه» or the currently approved product wording consistently; avoid implying RINOVYX collects the full product price.
- Do not promise automatic refunds or adjudication. Return-related wording must reflect the approved RINOVYX-fee-only policy and actual implemented process.

## 8. Handoff boundary with engineering

Design owns:
- Screen structure, hierarchy, visual styling, responsive behavior, component appearance, interaction annotations, Persian microcopy proposals and visual assets.

Engineering owns:
- Routes, data contracts, API calls, authentication, permissions, payment/fee recording, order state transitions, database schema, validation rules, security and deployment.

Before implementation, each screen handoff must include:
1. Screen purpose and user role
2. Entry points and exit/next actions
3. Mobile and desktop layout
4. Component/state variants
5. Exact Persian labels and helper text
6. Data fields required (for engineering mapping, not new schema assumptions)
7. Accessibility and responsive notes
8. Open questions / backend dependencies

Do not edit API, database, authentication, payment or order workflow behavior as part of design-only work. Shared HTML/CSS changes require coordination with engineering and should be delivered as isolated design assets/specifications until an agreed integration window.

## 9. Validation checklist before hi-fi sign-off

- [ ] Every P0 screen maps to an existing route or an explicitly approved new route.
- [ ] Every displayed action maps to an existing backend capability.
- [ ] Seller onboarding can be completed by a non-technical home seller.
- [ ] Buyer fee is explained before order commitment.
- [ ] Contact privacy states match the approved order rules.
- [ ] All backgrounds/surfaces remain light.
- [ ] Text contrast is readable on every surface.
- [ ] Mobile layouts work at 360px width and above.
- [ ] No V2 buyer/seller AI assistants appear in V1.
- [ ] RINA uses the founder-approved photo; no cartoon replacement.
- [ ] Chromium and WebKit visual/E2E checks pass after implementation.

## 10. Known dependencies / unresolved checks

- The approved RINA photo is not currently present in the repository at the time of this document. It must be added from the founder-provided original file; do not generate or substitute a face.
- Existing HTML routes and backend route/API mappings still need a full engineering cross-check before the screen inventory is treated as final.
- Existing design branch includes legacy styles and a shared art-direction layer; the failing browser background-color assertion must be reconciled with the approved light palette, then both Chromium and WebKit rerun.
- Existing docs may contain superseded business rules. The latest founder-approved V1 rules in this document take precedence for design intent, but engineering must confirm the authoritative implementation contract before coding.

---

**Next design deliverable:** P0 mobile-first wireframe specifications for marketplace home, product detail, seller onboarding, seller dashboard, add-product flow, buyer order registration and order detail.
