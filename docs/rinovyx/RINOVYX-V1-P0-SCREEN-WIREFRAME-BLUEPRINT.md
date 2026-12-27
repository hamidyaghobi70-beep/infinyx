# RINOVYX V1 — P0 Screen Wireframe Blueprint

**Deliverable:** 02 — structural wireframes and interaction notes  
**Status:** Low-fidelity design specification; visual comps follow after route/state validation  
**Related:** `RINOVYX-V1-UX-IA-AND-SCREEN-MAP.md`, issue #378

This document defines screen hierarchy and behavior without changing application routes, APIs, database contracts or order logic. It is the design handoff baseline for the P0 screens.

## Shared responsive frame

### Mobile (primary)
- Viewport reference: 390 × 844; validate from 360px wide.
- Header: compact brand mark + page context; avoid oversized navigation.
- Main content: one-column flow, 16px side gutters, 12–16px vertical rhythm.
- Primary CTA: full-width when it is the next required step; sticky only when it does not cover content.
- Navigation: compact bottom navigation for signed-in role areas, subject to existing routes.
- Cards: white / very pale lilac, thin lavender border, soft shadow; never dark.
- Forms: one field per row; labels above fields; inline Persian helper/error text.
- Touch controls: comfortable 44px minimum target.

### Desktop
- Content max width: approximately 1180px.
- Header navigation across the top for public pages.
- Signed-in areas: light sidebar + main content; no dark sidebar.
- Use two-column layouts only where they improve task completion (e.g. product image/details, dashboard summary).
- Keep primary actions visible without requiring horizontal scrolling.

## Screen 01 — Marketplace home

**User goal:** Find a product quickly or enter a seller's store.

### Mobile hierarchy
1. Header: official logo, search icon/field, account entry.
2. Intro block: «بازارچه دوست‌داشتنی رینوویکس» with short supporting sentence.
3. Search field: prominent, clear placeholder «چی دنبالشی؟».
4. Horizontal category chips with clear selected state.
5. Featured product area: large product photography; avoid tiny thumbnail grids.
6. Product feed: one prominent product card per row.
7. Seller invitation: small, friendly link/card «فروشنده‌ای؟ بازارچه‌ات رو بساز».
8. Footer/help links.

### Desktop hierarchy
- Header with logo, search, marketplace navigation and account actions.
- Intro/search in a balanced hero area; avoid oversized empty hero.
- Category rail followed by a multi-column product grid with generous image area.
- Seller invitation remains secondary to buyer discovery.

### Product card anatomy
- Product photo (dominant)
- Product title
- Price, clearly formatted
- Seller/store name and city
- Favorite action
- No unsupported ratings, stock claims, delivery promises or fake social proof

### States
Loading skeleton; first-visit populated state; no search results; category empty; network/error state.

## Screen 02 — Product detail

**User goal:** Understand the product and decide whether to register an order.

### Mobile hierarchy
1. Back navigation + favorite.
2. Large product image/gallery.
3. Product title and price.
4. Seller row: store name + city only before order confirmation.
5. Product description and relevant attributes.
6. Clear fee explanation panel: «کارمزد رینوویکس» and calculated amount, using the system's actual calculation.
7. Primary CTA: «ثبت درخواست خرید».
8. Supporting note: price collection, delivery method and timing are agreed directly between buyer and seller.

### Desktop hierarchy
Two columns: image gallery (larger) and purchase information. Fee explanation and CTA remain visible in the information column.

### Privacy rule
Before the required order/fee confirmation, do not show seller phone or exact address. City/location may be shown. Do not imply that selecting the CTA itself releases contact data.

### States
Available; unavailable; seller/store unavailable; incomplete description; image unavailable; request submission error.

## Screen 03 — Seller onboarding

**User goal:** Publish a first store with minimum friction.

### Mobile hierarchy
1. Welcome title: «بیا بازارچه‌ات رو راه بنداز».
2. Three-step progress: اطلاعات فروشگاه → اولین محصول → انتشار.
3. Current step form with only essential fields.
4. Plain Persian examples and helper text.
5. Primary CTA and secondary «بعداً ادامه می‌دم» only if draft persistence exists.
6. Completion view with store preview and share link.

### Form principles
- Do not ask for optional details before first publish.
- Show field errors beside the field.
- Preserve entered values on validation failure.
- Explain image requirements in plain language.
- Never claim a store is published until the backend confirms it.

### States
Not started; in progress; validation error; save pending; saved; publish pending; published; recoverable error.

## Screen 04 — Seller dashboard

**User goal:** Know what needs attention and reach the main selling tasks.

### Mobile hierarchy
1. Greeting + store name/status.
2. Main CTA: «افزودن محصول».
3. Small summary cards: products and orders, only using real available metrics.
4. «سفارش‌های جدید» preview.
5. «محصولات من» preview.
6. RINA marketing entry card.
7. Bottom navigation: خانه، محصولات، سفارش‌ها، درآمد و تسویه، رینا.

### Desktop hierarchy
- Light sidebar navigation.
- Main top row: store identity and primary add-product action.
- Compact metrics row.
- Two-column lower area: order attention list and product preview.
- RINA card placed as a useful tool, not a blocking modal or dominant hero.

### First-time empty state
Show a friendly illustration and one instruction: add the first product. Do not show empty charts, zeros everywhere or technical setup terminology.

## Screen 05 — Add / edit product

**User goal:** Add a product without needing technical knowledge.

### Mobile hierarchy
1. Page title and short instruction.
2. Image upload area with preview and remove/replace controls.
3. Product name.
4. Price.
5. Category selector.
6. Description.
7. Additional fields only if required by the existing product schema.
8. Preview summary.
9. Primary CTA: «ذخیره محصول» or «انتشار محصول» according to the real workflow.

### Interaction notes
- Upload progress and failure must be visible.
- Keep form values when image upload fails.
- Validate price and required fields with Persian inline messages.
- Do not invent product caps or categories in the interface; use the authoritative backend configuration.

### States
Empty; editing; image uploading; upload failed; validation failed; saving; saved; publish result.

## Screen 06 — Buyer order registration

**User goal:** Understand the RINOVYX fee and complete the order-registration step.

### Mobile hierarchy
1. Product summary (thumbnail, title, seller city).
2. Item price.
3. Fee calculation: fixed 7% of product price, with the exact amount shown.
4. Plain explanation of what the RINOVYX fee covers.
5. Clear statement that the product price is collected by the seller according to the buyer-seller agreement; RINOVYX does not collect the full product price.
6. Payment/recording instructions matching the actual implemented manual process.
7. Confirmation action.
8. Privacy and contact visibility note.

### Critical content
- Never call the fee «بیعانه» if the approved product wording is «کارمزد».
- Do not imply a payment gateway exists.
- Do not say the order is confirmed until the payment/fee record is actually confirmed.
- Do not display seller phone or exact address before confirmation.

### States
Review; instructions; awaiting record/verification; confirmed; rejected/failed; retry/help. Include only states supported by the actual workflow.

## Screen 07 — Buyer order detail

**User goal:** Understand order status and coordinate with the seller.

### Mobile hierarchy
1. Order reference and status label.
2. Product summary.
3. Compact status/timeline area, limited to actual backend states.
4. Seller city and store identity.
5. After confirmation only: order-specific seller contact details permitted by policy.
6. Agreement reminder: buyer and seller coordinate product payment and delivery method/timing directly.
7. Help link.

### States
Pending confirmation; confirmed; seller response pending; accepted; cancelled/closed; completed — only where each state exists in the implementation.

## Shared microcopy principles

- Use «بازارچه»، «محصولات من»، «سفارش‌ها»، «درآمد و تسویه» and «رینا».
- Prefer short phrases: «عکست رو اضافه کن»، «قیمت محصول»، «بازارچه‌ات آماده‌ست».
- Avoid bureaucratic/legal phrasing and unexplained technical terms.
- Explain the next action before asking the user to take it.
- Error messages should state what happened and how to recover.

## Visual composition rules

The latest approved direction supersedes earlier near-white palette notes in this blueprint.

- Page canvas: medium lilac `#CDB9EE`, with tonal section bands around `#DCCCF4`.
- Cards and panels: lilac `#E9DDF8`; raised inputs and small insets: `#F1E9FB`. Pure white must not dominate the page.
- Primary text: dark purple `#43206F`; headings: deeper purple `#321052`; secondary text: `#684B8C`.
- Electric pink `#F044A5`: controlled highlight, selected state and focus accent only.
- Purple-to-magenta treatment: primary CTA only, with label contrast checked.
- No dark panels, green, gold, cyan or turquoise.
- Photography should lead product discovery. Decorative vector artwork must never be mistaken for real seller inventory.
- Official logo must be used unchanged.
- RINA face must be the founder-approved original photo; no cartoon replacement.

## Engineering handoff checklist per screen

- [ ] Existing route confirmed
- [ ] Data fields mapped to existing API/schema
- [ ] Actions mapped to real backend capability
- [ ] Permission and privacy rules verified
- [ ] All states mapped to actual workflow
- [ ] Persian labels approved
- [ ] Mobile and desktop variants reviewed
- [ ] Keyboard/focus and contrast checked
- [ ] Chromium and WebKit checks pass after implementation

**Next design step:** create high-fidelity visual compositions for the marketplace home and seller onboarding first, then extend the approved component language to the remaining P0 screens.
