# RINOVYX V1 — P0/P1 Screen Design Details: Products, Orders, Finance and RINA

**Workstream:** UX/UI design  
**Status:** Detailed design handoff v1.0  
**Visual foundation:** Medium lilac canvas, purple typography, lilac surfaces, restrained electric-pink accents  
**Boundary:** Presentation and interaction specification only; engineering owns implementation and all business logic.

## Shared visual tokens

- Canvas: `#CDB9EE`
- Canvas-soft: `#DCCCF4`
- Surface: `#E9DDF8`
- Surface-raised: `#F1E9FB`
- Border: `#B49AD9`
- Text: `#43206F`
- Text-strong: `#321052`
- Text-muted: `#684B8C`
- Primary: `#7136B5`
- Accent: `#F044A5`

The canvas must remain visibly medium lilac. Do not use a white page background, dark sidebar, dark card, green, gold, cyan or turquoise. Use pink only for emphasis, selected states and focus.

## Screen 1 — Seller products list

### Goal
Let a home-based seller quickly see, add and maintain products without learning inventory-management terminology.

### Mobile layout
1. Header: «محصولات من» and a compact count only if the real count is available.
2. Primary CTA: «افزودن محصول».
3. Search field: «اسم محصولت رو بنویس».
4. Category/status filters as horizontally scrollable lilac chips.
5. Product list: one product per row/card with real image, name, formatted price and actual publication/availability state.
6. Each row has a clear edit action; secondary actions live in an overflow menu only if implemented.
7. Empty state: one illustration, one sentence and «اولین محصولت رو اضافه کن».

### Desktop layout
Light lilac sidebar, page title and add-product CTA in the top row, then search/filter controls and a readable product table/list. Avoid dense spreadsheet styling.

### States
Loading skeleton; first-use empty; filtered empty; populated; image missing; product unavailable; fetch error.

### Content rules
Do not invent inventory counts, view counts, stock levels, ratings or sales performance. Use only fields that the existing API returns.

## Screen 2 — Add/edit product

### Mobile layout
1. Title: «محصول جدید» or «ویرایش محصول».
2. Image area with a large preview and actions «افزودن عکس»، «جایگزین کردن»، «حذف عکس».
3. Required fields in this order: product name, price, category, short description.
4. Additional fields only when the current product schema requires them.
5. Persistent bottom CTA: «ذخیره محصول» or «انتشار محصول» matching the actual supported action.

### Interaction states
- Empty form.
- Image selected.
- Uploading with visible progress.
- Upload failed with retry.
- Field validation error.
- Saving.
- Saved / publish result.
- Recoverable server error.

### Persian microcopy examples
- Name: «اسم محصولت چیه؟»
- Price helper: «قیمت رو به تومان وارد کن.» (only if the system's currency is confirmed as toman)
- Image helper: «یه عکس روشن و واضح از محصولت بذار.»
- Description: «چی باعث می‌شه این محصول خاص باشه؟»

Do not add an unconfirmed currency label, category list, product cap or mandatory field. Engineering must map these to the current schema.

## Screen 3 — Seller order list

### Goal
Show which orders need the seller's attention and make the next supported action obvious.

### Mobile layout
1. Title: «سفارش‌ها».
2. Compact status filters using only statuses present in the backend.
3. Each order card: product thumbnail, product title, order reference, date if available, buyer display name only if permitted, and status text.
4. One action: «دیدن سفارش» opens the order detail.
5. Empty state: «هنوز سفارشی نداری» with a link back to the store preview.

### Desktop layout
A readable list with clear row spacing and status labels. Keep the content area light lilac; no dark table header.

### States
No orders; new orders; mixed statuses; filtered empty; loading; error.

### Rules
Never imply that an order is accepted until backend state confirms it. Never fabricate timestamps, buyer identity or order totals.

## Screen 4 — Seller order detail

### Mobile layout
1. Back link and order reference.
2. Clear status label in text, not color alone.
3. Product summary and quantity only if the backend provides it.
4. Buyer and order details permitted by the approved privacy rule.
5. Primary action only when supported by the real workflow, e.g. «پذیرش سفارش».
6. Secondary help link.

### Contact/privacy
Before the required RINOVYX fee/payment confirmation, seller contact data is not exposed to the buyer. After confirmation, reveal only the order-specific contact details permitted by policy. Seller sees buyer contact/address only when the order state permits it. Do not expose private details in list previews or notifications.

### Seller/buyer agreement
Use a short note: «هزینه محصول و روش و زمان تحویل رو مستقیم با خریدار هماهنگ کن.» RINOVYX does not set a delivery deadline or manage the delivery.

### States
Pending seller response; accepted; declined/cancelled; closed/completed — only if each exists in the implementation.

## Screen 5 — Buyer order list and detail

### Order list
- Title: «سفارش‌های من».
- Compact cards with product photo, title, store/city, order reference and current confirmed status.
- Empty state links back to «بازارچه».
- No seller phone or exact address in list cards.

### Order detail
- Product and fee summary.
- Status timeline only from real backend states.
- Before fee confirmation: seller city/location only.
- After fee confirmation: show the order-specific seller contact details allowed by policy.
- Plain note that product payment and delivery method/timing are agreed directly with the seller.
- Help entry should not imply RINOVYX arbitrates the entire buyer-seller dispute.

## Screen 6 — «درآمد و تسویه» (seller finance area)

### Goal
Explain the seller's relationship with RINOVYX without implying that RINOVYX receives the full product price.

### Layout
1. Page title: «درآمد و تسویه».
2. Short explanation: «پول خود محصول رو طبق توافق مستقیم از خریدار می‌گیری؛ رینوویکس فقط کارمزد خودش رو دریافت می‌کنه.»
3. Summary cards only for real available values, such as recorded RINOVYX commission or confirmed fee adjustments.
4. Activity list with date, order reference, amount and plain-language event label, only when those records exist.
5. Help text for any fee refund/adjustment, aligned to the approved policy.

### Strict content rules
- Do not display seller product proceeds as a RINOVYX-held balance.
- Do not invent withdrawal, payout, settlement or bank-transfer actions.
- Do not imply escrow, a gateway, or that RINOVYX controls the seller's sale proceeds.
- RINOVYX commission is fixed at 7% for all product categories. Do not show category-specific rates.
- If an item is validly returned and policy requires the RINOVYX fee refund, the refund comes from RINOVYX's own share, not the seller's pocket. Present this only in the actual supported state.
- Any money amount must be bound to real backend data.

## Screen 7 — Buyer fee explanation and manual payment guidance

### Goal
Make the 7% RINOVYX fee understandable before the buyer commits.

### Layout
1. Product summary and product price.
2. Fee panel labeled «کارمزد رینوویکس».
3. Display the exact 7% calculation and final amount returned/calculated by the actual system.
4. Short explanation: «این مبلغ کارمزد خدمات رینوویکس برای ثبت سفارش است.»
5. Clear statement: «هزینه خود محصول رو طبق توافق مستقیم به فروشنده پرداخت می‌کنی.»
6. Instructions for the currently implemented manual payment/recording process.
7. Confirmation state only after the system confirms the required fee record.

### Rules
- Do not call the fee «بیعانه».
- Do not imply a card gateway or automated online checkout exists.
- Do not expose seller phone or exact address before confirmation.
- Do not claim order confirmation merely because the user tapped a button or uploaded a receipt.

## Screen 8 — RINA marketing workspace (V1)

### Goal
Give sellers one approachable marketing assistant, with low cognitive load.

### Visual identity
Use the founder-approved original photographic RINA image at `public/images/rinovyx-rina-avatar.svg` (optimized 256px WebP embedded in SVG for static hosting). It is now used in the marketplace RINA entry card and the RINA workspace. RINA is a blonde woman with the approved purple RINOVYX cap and purple hoodie. Do not use the rejected cartoon SVG as her face. Do not redesign her identity. The current asset is a square portrait crop for compact cards; retain the original approved portrait for larger hero compositions.

### Entry card
Title: «رینا کنارت تا بهتر رشد کنی»  
Supporting line: «برای معرفی بهتر محصولت و آماده‌کردن محتوای بازاریابی کمکت می‌کنم.»  
CTA: «شروع کنیم»

### Workspace layout
1. RINA identity/photo and short welcome.
2. One clear prompt: «می‌خوای برای کدوم محصول محتوا بسازیم؟»
3. Product selector only if a real product list is available.
4. Short guided questions, one at a time.
5. Result area with clear output sections and copy action if supported.
6. Retry/edit prompt action only if supported by the application.

### Example task chips
- «معرفی محصول»
- «متن اینستاگرام»
- «ایده برای استوری»
- «پیشنهاد بهتر کردن توضیحات محصول»

Only show task types that the implemented assistant can actually produce.

### States
Welcome; collecting input; generating; result; generation error; empty history. Do not imply automatic publishing to social networks, guaranteed sales, buyer support, seller account management or autonomous campaign execution.

### Scope
RINA is the only AI assistant in V1 and is marketing-focused. Buyer and seller assistants remain V2.

## Cross-screen accessibility and responsive QA

- Persian text must remain RTL; isolate Latin RINOVYX and numeric prices where necessary.
- Body text must remain readable against the lilac canvas and raised lilac surfaces.
- Interactive targets should be at least 44px high where practical.
- Keyboard focus must be visible and use the purple/pink focus token.
- Statuses must include text labels; color alone is insufficient.
- Test 360px, 390px, 430px, tablet and desktop.
- Check long Persian product names, long prices, missing photos and narrow screens.
- Review loading, empty, error, disabled, focus and success states.
- Chromium and WebKit must pass after implementation.

## Engineering handoff boundary

This document does not authorize changes to routes, APIs, schema, authentication, payment logic, order states, permissions or deployment. Engineering must map every proposed field and action to existing contracts before implementation. Any unsupported action should be hidden rather than simulated.
