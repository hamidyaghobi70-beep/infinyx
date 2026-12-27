# RINOVYX V1 — Product Detail and Checkout UX

**Workstream:** UX/UI design  
**Status:** Design handoff v1.0  
**Scope:** Product detail, order registration, manual RINOVYX fee payment, confirmation and privacy states.  
**Boundary:** Presentation and interaction specification only. Engineering owns routes, API contracts, validation, payment verification, authorization, persistence and state transitions.

## 1. Visual system

Use the approved medium-lilac design system consistently:

- Page canvas: `#CDB9EE`
- Soft canvas: `#DCCCF4`
- Main surface: `#E9DDF8`
- Raised surface: `#F1E9FB`
- Border: `#B49AD9`
- Body text: `#43206F`
- Strong headings: `#321052`
- Muted text: `#684B8C`
- Primary purple: `#7136B5`
- Deep purple: `#512080`
- Electric-pink accent: `#F044A5`

The page itself must remain visibly lilac. Do not use a dark page, dark cards, white-dominant surfaces, green, gold, cyan or turquoise. Use pink only for primary emphasis, selected states and focus.

## 2. Product detail page

### Primary goal
Help a buyer understand the actual product, its price and seller before starting an order. The page must feel trustworthy and easy to scan on a small Android screen.

### Mobile information order
1. Compact top bar: back to «بازارچه», official RINOVYX mark and existing account/navigation actions.
2. Product photo gallery: one large image first; thumbnails only when multiple real images exist. Preserve image aspect ratio and provide a clear image-loading/failure state.
3. Product title and current actual price, visually dominant.
4. Seller strip: actual store name and city/location only. Do not expose seller phone, direct messaging details or exact address before the approved order/payment state.
5. Product description, preserving seller-authored content and line breaks.
6. Product availability or publication state only when supplied by the existing product data.
7. Fee explainer card:
   - Heading: «کارمزد رینوویکس»
   - Explain in plain Persian that the RINOVYX fee is ۷٪ of the product price.
   - Show a calculated amount only when the actual product price is available and the existing implementation can calculate it reliably.
   - Clarify that the product price is paid directly to the seller according to the buyer-seller agreement; RINOVYX does not collect the product price.
8. Persistent primary action: «ثبت سفارش».
9. Short delivery note: «روش و زمان تحویل رو مستقیم با فروشنده هماهنگ می‌کنی.»

### Desktop layout
Use a two-column composition: gallery on one side and product summary, seller identity, fee explanation and CTA on the other. Description and additional product information continue below. Do not turn the page into a dense marketplace admin panel.

### Product states
- Loading: stable image and text skeletons without layout jumps.
- Image unavailable: lilac neutral placeholder and explicit missing-image label; never invent a replacement product photo.
- Available: normal product information and CTA.
- Unavailable/unpublished: clearly explain that the item cannot currently be ordered; hide or disable the order CTA according to actual backend state.
- Not found: concise Persian message and link back to «بازارچه».
- Fetch failure: recoverable error with retry.

### Content and data integrity
Never invent price, stock, sales count, review score, seller name, location or availability. Only display fields returned by the real product endpoint. Do not show a fabricated discount, countdown, scarcity message or buyer activity.

## 3. Order registration

### Goal
Make the boundary between the seller's product price and RINOVYX's fee unmistakable before the buyer proceeds.

### Mobile sequence
1. Heading: «ثبت سفارش».
2. Compact product summary: actual product image, title, seller/store name and product price.
3. Cost breakdown:
   - «قیمت محصول» — paid directly to the seller under the buyer-seller agreement.
   - «کارمزد رینوویکس (۷٪)» — paid to RINOVYX through the currently supported manual payment instructions.
   - «مبلغ قابل پرداخت به رینوویکس» — the fee amount only, not the product price.
4. Seller location: city/location only before the required confirmation. Do not show phone number, exact address or direct contact details.
5. Agreement note, written in plain Persian:
   «قیمت خود محصول رو مستقیم با فروشنده هماهنگ می‌کنی. روش و زمان تحویل هم با توافق خودتونه؛ رینوویکس فقط شما رو به هم وصل می‌کنه و کارمزد خودش رو دریافت می‌کنه.»
6. Required buyer information fields only if required by the existing order API. Do not invent extra fields or collect sensitive data without a functional requirement.
7. Primary CTA: «ادامه و دیدن روش پرداخت کارمزد».
8. Secondary action: «بازگشت به محصول».

### Fee calculation presentation
- Display the rate as exactly ۷٪ for every product category.
- Calculate the fee from the actual product price using the same rounding rule as the backend. If the rounding rule is not exposed to the UI, show the backend-provided fee quote instead of calculating a separate value in the browser.
- Do not add shipping, seller proceeds, gateway charges, taxes or any other amount unless the current backend explicitly supplies it.
- Label all amounts clearly in تومان only if the existing product/order data confirms that unit.

## 4. Manual fee payment instructions

### Goal
Guide the buyer through the existing manual card-to-card / IBAN process without implying an online payment gateway.

### Layout
1. Heading: «پرداخت کارمزد رینوویکس».
2. Order reference and fee amount, both from the actual order response.
3. Payment recipient details exactly as supplied by the trusted server response. Never hardcode bank/card details in a design asset or static page.
4. Copy action beside each supplied payment identifier, with accessible confirmation text.
5. Instructions:
   - Pay only the displayed RINOVYX fee amount.
   - Use the order reference in the payment description only if the current process explicitly requires it.
   - Submit the receipt/reference information only through the supported existing flow.
6. Primary CTA should match the real implementation, e.g. «ثبت اطلاعات پرداخت» only when such a server-supported action exists.
7. A clear note: «ثبت اطلاعات پرداخت به‌تنهایی به معنی تأیید پرداخت نیست.»

### Statuses
Use text and iconography in addition to color:
- «در انتظار ثبت اطلاعات پرداخت»
- «در انتظار بررسی»
- «پرداخت تأیید شد»
- «نیاز به اصلاح اطلاعات پرداخت»
- «پرداخت تأیید نشد»

Show only statuses returned by the backend. Do not fabricate an automatic verification promise or estimated review time.

## 5. Confirmation and contact visibility

### Before fee confirmation
- Buyer sees seller's city/location only.
- Buyer does not see seller phone, exact address or direct contact channels.
- Seller does not receive buyer phone/address in an order preview unless the existing approved state explicitly permits it.
- Do not reveal private contact information in browser notifications, order-list cards, page metadata or analytics labels.

### After fee confirmation
- Show only the order-specific contact details permitted by the approved privacy policy.
- Provide a clear explanation that buyer and seller should coordinate product payment and delivery directly.
- Do not expose contact details for unrelated orders or other sellers.

### Confirmation message
«کارمزد این سفارش تأیید شد. حالا می‌تونی برای پرداخت قیمت محصول و هماهنگی تحویل، مستقیم با فروشنده در ارتباط باشی.»

Display this only after the backend confirms the required state.

## 6. Returns and fee explanation

Do not present RINOVYX as an escrow service, payment gateway, delivery operator or full dispute-resolution service.

Use concise explanatory copy:
«اگر کالا واقعاً برگشت داده بشه و بازپرداخت کارمزد طبق شرایط سفارش تأیید بشه، سهم کارمزد رینوویکس به خریدار برگردونده می‌شه.»

Do not imply that the seller must reimburse RINOVYX from personal funds. Do not promise an unconditional refund or invent a return window; show the actual applicable policy and server state.

## 7. Responsive and accessibility requirements

- Design mobile-first for narrow Android screens, then scale to tablet and desktop.
- Keep the main CTA reachable without covering form fields or browser controls.
- Minimum comfortable touch target: 44 CSS pixels.
- Visible keyboard focus using the approved pink focus accent.
- Every input has a persistent visible label; placeholders are examples, not labels.
- Error messages appear next to the affected field and are announced through an appropriate live region.
- Do not communicate status by color alone.
- Respect reduced-motion preferences and avoid heavy animation.
- Prevent horizontal overflow at 320px viewport width.
- Preserve RTL direction, Persian labels and readable number formatting.

## 8. QA acceptance checklist

- [ ] Product photo and all product details come from real product data.
- [ ] Product detail uses the medium-lilac canvas and purple typography.
- [ ] Seller city is visible while private contact details remain hidden.
- [ ] Product price and RINOVYX fee are visually separate.
- [ ] The fee rate is consistently ۷٪ for every category.
- [ ] The product price is not described as payable to RINOVYX.
- [ ] No gateway, escrow, seller payout or delivery-management language appears.
- [ ] Manual payment recipient details are supplied by the trusted backend response.
- [ ] Payment submission is not presented as payment confirmation.
- [ ] Contact details appear only after the required server-confirmed state.
- [ ] Return copy does not promise an unsupported refund or shift RINOVYX's fee refund to the seller.
- [ ] Empty, loading, unavailable, validation and recoverable error states are designed.
- [ ] 320px mobile, common Android widths, tablet and desktop are checked.
- [ ] Chromium and WebKit screenshots are reviewed before the design is accepted.

## 9. Engineering handoff boundary

This document does not authorize or specify new API endpoints, database columns, payment verification logic, authentication changes, order state transitions or financial ledger changes. Engineering must map each screen to the existing contracts and report any missing capability rather than silently adding behavior. If a required state or field does not exist, omit it from the UI until engineering confirms the contract.
