# RINOVYX V1 — UX/UI Reconciliation & Design Handoff
**Date:** 2026-12-27  
**Scope:** Design-only audit and implementation-ready UX/UI direction  
**Branch:** `design/rinovyx-v1-ux-reconciliation-20261227`  
**Baseline:** PR #365 head `d3503871b5d8b18ea4908d3c297640e819048b50`

> This document is a design handoff, not an implementation claim. No application source, API, database, migration, deployment, or shared audit file is changed by this document.

## 1. Product decisions this handoff must preserve

- Product name is exactly **RINOVYX**.
- V1 is Persian-first and Persian-only in the customer-facing experience. Do not expose a language switch until localization is deliberately shipped and tested.
- V1 is for small and home businesses; avoid enterprise-style terminology and operational complexity.
- The V1 AI assistant is **RINA**, focused on seller marketing assistance. Buyer and seller autonomous agents, prospect hunting, and market discovery remain future-version capabilities unless separately approved.
- RINA's approved expression is friendly, supportive, and practical. It prepares content from seller-provided product information; it must not imply automatic publication unless that action is explicitly supported and approved.
- V1 marketplace positioning: «RINOVYX؛ بازارچهٔ آنلاین کسب‌وکارهای کوچک و خانگی».
- The seller's marketplace entry should be a compact, clear navigation item labelled «بازارچه», not a large promotional banner that could imply the platform is taking over the seller's audience.
- Product photography and product presentation are central. The marketplace feed should make one product feel substantial (roughly half of the first viewport on mobile where practical), rather than compressing everything into tiny cards.
- The official RINOVYX logo asset must be reused as-is. Do not redraw, recolor, or substitute it.
- V1 has no payment gateway. The buyer-facing RINOVYX commission is 7% across all product categories. Seller and buyer agree directly on the product price collection and delivery method/time. Do not design a wallet/escrow/gateway flow as if it were the approved V1 model.
- Before the RINOVYX commission is recorded, expose only seller city/location; after payment is recorded, reveal order-specific contact details according to the approved order flow.

## 2. Evidence-based current-state findings

The following findings were read from the repository at the stated baseline; they describe the inspected files, not a claim that the latest production deployment serves them.

### Seller workspace
- `public/index.html` includes the official logo at `/assets/rinovyx-official-logo.webp`.
- The workspace already has sections for dashboard/overview, orders, products, acquisition/performance, and a RINA marketing conversation.
- The RINA panel currently says «رینا؛ کمک‌یار معرفی محصول» and explains that it prepares copy from information the seller entered. This is directionally aligned with the V1 marketing-only scope.
- `public/rinovyx-seller-panel.css` currently establishes a dark palette with near-black backgrounds, purple, electric blue and strong cyan/turquoise. Additional later rules introduce warm red, turquoise, and gold accents. This conflicts with the approved visual direction that excludes turquoise, green, and gold.
- Seller navigation and the page contain many operational/analytics elements. The design should prioritize a simple daily workflow over dashboard density.
- The marketplace entry currently appears as a larger seller-facing panel/link. Replace its visual treatment with a compact navigation destination labelled «بازارچه» when implementation is scheduled.

### Public marketplace
- `public/marketplace.html` currently uses a warm cream/beige background, pastel hero treatment, and CSS tokens for purple, pink, red, blue, cyan, yellow, and green.
- The current hero includes a yellow glow and the current stall examples include green-toned surfaces.
- The public navigation currently exposes «کیف پول اعتباری». This conflicts with the currently approved V1 no-gateway/manual commission model and must not be presented as an active V1 payment feature unless product ownership explicitly re-approves it.
- The visual direction is closer to a handmade/local bazaar than the seller workspace, but its palette needs reconciliation with the current brand brief.

### Scope boundary
- Prospect-discovery code and documents are not a reason to expose a Hunter feature in V1. Keep RINA marketing in V1 and keep the RINA Hunter / prospect discovery experience hidden and deferred to a future release.
- This handoff does not authorize edits to the underlying seller workspace, marketplace, RINA runtime, database, or engineering audit work.

## 3. Approved visual system for V1

### Palette
Use a restrained, consistent palette across marketplace and seller workspace:

| Role | Direction | Usage |
|---|---|---|
| Primary | Deep purple / vivid purple | Main actions, active navigation, brand surfaces |
| Secondary | Magenta / arganvan | Highlights, selected states, small accents |
| Accent | Electric blue | Focus, links, informative highlights |
| Warm accent | Electric red / coral-red | Limited alerts and important emphasis |
| Light surfaces | Soft lilac / white / pale lavender | Cards, forms, marketplace surfaces |
| Dark surfaces | Deep navy / charcoal-purple | Optional seller workspace surfaces, not pure black everywhere |

Do not use green, gold/yellow, or turquoise/cyan as brand accents. Keep contrast accessible; do not use neon text for long paragraphs or small body copy.

### Typography and language
- Persian RTL is the default for all V1 screens.
- Use one consistent Persian-capable font family and a clear hierarchy.
- Use conversational Persian microcopy. Prefer short labels such as «محصولات من»، «سفارش‌ها»، «درآمد تسویه»، «بازارچه» and «کمک رینا».
- Avoid legalistic copy and internal engineering terms in customer-facing UI.
- Use Persian numerals consistently in customer-facing summaries where the platform's existing number formatting supports it.

### Components
- Rounded cards with restrained depth; avoid excessive gradients, glass effects, and decorative neon borders.
- Primary CTA must be visually obvious and unique within each screen.
- Secondary actions should remain quiet text or outline controls.
- Inputs need visible labels, clear validation, and helpful examples.
- Empty states should explain the next action and provide one relevant CTA.
- Loading, error, disabled, success, and permission states must be designed, not left to browser defaults.

## 4. Seller workspace — target information architecture

Keep the first-level navigation small and task-oriented:

1. **خانه** — short daily summary and one clear next step.
2. **محصولات من** — add/edit/archive products; show the product cap and review state in plain language.
3. **سفارش‌ها** — order status and the next action required from the seller.
4. **درآمد تسویه** — only RINOVYX commission/refund records and seller-facing settlement information supported by the actual model; do not imply a stored-value wallet.
5. **بازارچه** — compact link to the public marketplace and the seller's public storefront.
6. **کمک رینا** — marketing assistant entry point.

Do not put analytics, campaign funnels, referrals, customer acquisition metrics, or future Hunter controls in the primary navigation. Where such data is genuinely available and useful, place it under a secondary «گزارش‌ها» area or progressively disclose it.

### Seller home screen
Above the fold:
- Friendly greeting and store status.
- One main action: «افزودن محصول».
- Up to three small status summaries: products needing attention, orders needing action, and current commission/refund status.
- A compact «بازارچه» shortcut.
- A small RINA assistance prompt, not a large chatbot takeover.

### Product management
- Product list should prioritize image, title, price, availability, and review/publication status.
- Make add/edit product a short guided flow: photo → name/category → price/details → preview → submit.
- Explain the default product limit and review-based extension in plain language.
- Provide clear image upload progress, retry, and upload failure messages.
- Do not silently crop or replace seller photos.

### Orders
- Use a simple status timeline and a single next action.
- Explain that product price collection, delivery method, and delivery timing are agreed directly between buyer and seller.
- Do not imply that RINOVYX controls delivery deadlines or holds the seller's product proceeds.
- Hide phone and exact address until the approved commission/payment condition is met; show city/location beforehand.

### RINA marketing assistant
- Keep the assistant in a focused workspace with suggested tasks: «معرفی محصول»، «کپشن اینستاگرام»، «ایده استوری»، «پیشنهاد بهتر کردن توضیحات».
- Show which seller/product information RINA used.
- Let the seller edit, copy, regenerate, and approve generated text.
- Clearly label generated content as a draft. No automatic social posting unless a future integration and explicit approval support it.
- Avoid exposing buyer-assistant, seller-agent autonomy, prospect search, or Hunter controls in V1.

## 5. Public marketplace — target experience

### First viewport
- Header: official logo, search, categories, «ورود فروشنده»/«فروشگاه من» as appropriate.
- Hero: concise value proposition and one CTA to browse products; avoid oversized promotional copy.
- First product should be large and image-led, using approximately half the mobile viewport where practical.
- Seller identity, city, product price, and availability should be easy to scan.
- Keep the warm handmade/local-bazaar feeling, but use the approved purple/arganvan/electric-blue family rather than green/gold/turquoise accents.

### Product card
Required hierarchy:
1. Product photo.
2. Product title.
3. Seller/store name and city.
4. Price.
5. Availability/status.
6. One clear action to view product.

Avoid multiple competing buttons, tiny thumbnails, decorative badges without meaning, or unverified ratings/claims.

### Search and categories
- Search must work with Persian text and common spelling variations where supported.
- Category filters should be compact and horizontally scrollable on mobile.
- Empty search results should offer a reset and show relevant categories.
- Do not add a category or product claim that is not backed by actual catalogue data.

### Buyer purchase explanation
- Clearly distinguish the product price from the RINOVYX commission.
- Explain the 7% commission before the buyer commits.
- Do not call it a deposit if the current approved wording is «کارمزد».
- Explain that product payment and delivery arrangements are agreed between buyer and seller.
- Do not display a wallet/credit balance or gateway checkout as the V1 purchase mechanism.

## 6. Mobile-first acceptance checklist

- [ ] RTL layout remains correct at 320px, 360px, 390px, and 430px widths.
- [ ] No horizontal page overflow.
- [ ] Primary CTA is visible without scrolling on key task screens.
- [ ] Tap targets are comfortably sized (aim for at least 44px).
- [ ] Sticky navigation does not cover focused inputs, dialogs, or section headings.
- [ ] Product imagery preserves its subject and does not become an unreadable thumbnail.
- [ ] Forms are usable with Android keyboard open.
- [ ] Error and success feedback is visible and announced accessibly.
- [ ] Contrast is sufficient in light and dark states.
- [ ] Reduced-motion preference is respected.
- [ ] Customer-facing copy remains Persian and conversational.
- [ ] Official logo asset is used without modification.

## 7. Implementation handoff and non-goals

This document is design guidance only. When engineering schedules implementation:
1. Confirm this handoff against the latest founder-approved product model.
2. Ask the current code/audit owner to identify files that are safe to change.
3. Implement in a separate, reviewable design branch; avoid concurrent edits to files under active audit.
4. Validate desktop and Android mobile screenshots against the acceptance checklist.
5. Run existing visual, accessibility, and end-to-end checks.
6. Do not merge or deploy until the project owner and required reviewers approve.

Explicit non-goals for V1:
- RINA Hunter / autonomous prospect discovery.
- Buyer AI agent and seller autonomous agent.
- In-platform payment gateway, stored-value wallet, or escrow.
- Automatic social publishing.
- RINOVYX-managed delivery deadlines or seller product-price collection.

## 8. Audit confidence and open verification

This is a source-level design audit of the files listed above. It does not establish:
- what is currently deployed on Render;
- whether every route is reachable in production;
- whether all product/order data is live rather than demo data;
- whether the complete Android responsive experience passes;
- whether the current PR head is still the newest repository state.

Before implementation, re-check the active branch and deployment commit, then compare the running screens against this specification.
