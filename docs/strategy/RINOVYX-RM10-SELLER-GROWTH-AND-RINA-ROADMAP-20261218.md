# RINOVYX RM10 — Seller Growth, Storefront Network & Rina Roadmap

**Date:** 2026-12-18  
**Product:** RINOVYX V1 — مسیر ۱۰ فروشگاه  
**Repository:** `hamidyaghobi70-beep/infinyx`  
**Working branch:** `work/rinovyx-10-store-pilot-20261217`  
**Related work:** Draft PR #324  
**Document status:** APPROVED PRODUCT DIRECTION — DESIGN AND IMPLEMENTATION GATES REMAIN  
**Owner:** Hamid Yaghoobi

---

## Governing strategic compass

This roadmap is subordinate to the active [RINOVYX Strategic Compass](RINOVYX-STRATEGIC-COMPASS-AND-DECISION-GATES.md). Use the compass for priority order, V1 scope boundaries, evidence standards and decision gates. Where this roadmap conflicts with a later founder-approved decision or a binding finance, security, privacy or seller contract, the higher-order source defined in the compass prevails.

## 1. Purpose and operating principle

RINOVYX is an online marketplace for small and home-based businesses. V1 is a deliberately lean pilot whose first objective is to onboard 10 suitable sellers, validate the complete order-to-payment-evidence cycle, and learn from real usage without upfront advertising spend.

The product must make each seller feel that they have a useful online storefront of their own, while remaining transparent that the storefront, marketplace discovery, order infrastructure and platform rules are provided by RINOVYX.

**Core sequence:** launch a reliable minimum V1; start improving Rina immediately after launch; release improvements in small, tested increments before sellers become eligible for the corresponding growth levels. Do not wait for a complete, expensive AI system before launching.

## 2. Target sellers and onboarding

- Prioritize home-based businesses and small online/Instagram sellers, not only traditional physical shops.
- Do not make a physical shop or a shop-specific trade license a universal prerequisite.
- Require reliable identity verification of the actual business owner and verification of seller/payment-settlement details before activation.
- Collect and verify the seller's settlement account ownership. Do not activate money settlement based only on unverified submitted details.
- Keep onboarding simple and explain responsibilities before the seller accepts the terms.
- Sellers remain responsible for product accuracy, quality, packaging, dispatch and fulfilment. RINOVYX provides the marketplace, records, buyer-facing process and complaint coordination according to the published policy.

## 3. Seller-owned storefront and shared marketplace network

Every seller should receive a dedicated storefront page and a shareable link that can be presented as the seller's own online shop.

The storefront should support:
- Seller identity, store description and approved branding.
- Seller catalogue, product details, photos, prices and fulfilment conditions.
- A stable share link and, where supported, a QR code.
- A clear route back to discovering other stores and products in the RINOVYX marketplace.

The shared marketplace should, within the approved V1 scope, provide:
- A public marketplace entry point.
- The four approved RM10 product categories; do not add or rename categories without a separate product decision.
- Shared product/store discovery and search at the level already supported by the implementation.
- A seller-specific storefront and product pages.
- Correct seller ownership of products and orders.
- Separate seller fulfilment/order records where a buyer's basket involves more than one seller, unless the existing verified architecture provides a safe supported alternative.

The network effect is intentional and beneficial: a customer arriving through Seller A's storefront may discover products from Seller B. This must be reflected in navigation and product discovery without obscuring which seller is responsible for each product and order.

Do not assume that every marketplace feature is already implemented. Inspect the current code and tests, record gaps, and extend existing capabilities rather than rebuilding the application from scratch.

## 4. Seller distribution, Instagram presence and sharing plan

Sellers should actively introduce their own storefront using channels they already use for their business:
- Put their RINOVYX storefront link in the Instagram bio/profile link.
- Share the storefront in Stories using a clickable Link Sticker where available.
- In posts and Reels, use a clear “لینک در بیو” call to action where caption URLs are not clickable.
- Use their own messaging channels, business pages, customer groups and QR materials where appropriate and permitted.

As part of the RM10 pilot participation expectations, sellers should also follow the official RINOVYX Instagram account to receive platform news, seller education and feature announcements. The official account URL must be confirmed by the owner before it is shown in onboarding or any UI.

The seller-sharing commitment must be clear, proportionate and limited to channels the seller actually uses. Do not require spam, unsolicited mass messaging or channels the seller does not operate. Explain the expectation before acceptance; use reminders and support rather than hidden penalties or extra commissions.

Following the official RINOVYX account is a requested participation commitment and prominent CTA, but it must not be a technical gate that blocks panel access because follow status cannot be reliably verified.

The seller should be encouraged to share their own storefront in the channels they actually use:
- Instagram bio and profile links.
- Stories using a clickable link sticker where available.
- Product posts/reels with a clear “link in bio” instruction when the caption URL is not clickable.
- Messaging channels, business pages and existing customer groups where appropriate.
- QR code on packaging, thank-you cards or printed materials when available.

Use seller-centered language such as “فروشگاه آنلاین من” and “محصولات من را اینجا ببینید”. Do not falsely imply that the seller owns or operates the RINOVYX platform itself. The interface should communicate both the seller's storefront identity and RINOVYX's role as the marketplace infrastructure.

A seller-sharing commitment may be part of the free-pilot participation agreement, but it must be clear, proportionate and limited to channels the seller actually uses. Avoid punitive rules, hidden conditions or extra commissions. A reasonable response to non-participation is a reminder and an opportunity to correct it, not an undisclosed penalty.

## 4A. Catalogue capacity and image-cost controls

- Initial/default capacity for a small or home-based seller: up to 50 products per storefront.
- Eligible stores may be reviewed for an increase up to 100 products; requests above 100 require separate review and approval.
- Current design ceiling: up to 5 seller-uploaded images per product. Per-file size, allowed formats/dimensions, compression, storage quota and delivery bandwidth are separate controls.
- Seller-uploaded product photos are not counted against Rina's AI image-generation quota. AI-generated promotional designs use a separate bounded quota and budget.
- Do not promise unlimited uploads. Enforce all product-count, image-count, file-size, storage and rate limits server-side, not only in the UI.
- The 50/100 capacities are product-policy limits, not a claim that storage and bandwidth costs have already been verified. Reassess after checking the actual storage provider and traffic pricing.

## 5. Rina — one bounded V1 marketing agent

V1 should provide one focused marketing assistant for the seller, not a collection of expensive agents.

Initial useful capabilities, subject to implementation and verification:
- Draft product descriptions from seller-provided facts.
- Draft captions and short promotional copy.
- Suggest practical ways to present a product or improve its listing.
- Help improve the seller's storefront content.
- Answer bounded questions using the seller's own catalogue and approved store information.

Rina must not invent stock, product properties, discounts, delivery promises, certifications or performance claims.

For seller promotional artwork, the seller's product and store identity must remain dominant. Do not place the RINOVYX logo on the seller's promotional image/post. Preserve the seller's real product photo rather than regenerating or altering the product; add only the approved graphic layout and seller-approved copy. A small optional text reference to the seller's storefront on RINOVYX may be used, but must not dominate the artwork. Seller review is required before any draft is published or sent externally.

The seller-facing experience should use ownership-oriented wording such as **«عامل بازاریابی فروشگاه من»** or **«بازاریاب فروشگاه شما»**. RINOVYX can be identified transparently as the provider of the tool and platform. This is product language that improves clarity and motivation, not a reason to conceal platform ownership, commercial terms or data practices.

V1 does not authorize Rina to send cold messages, send unsolicited promotional messages, publish automatically to social networks, change prices/stock, issue refunds or move money. Drafting content is distinct from publishing or sending it.

## 6. Seller loyalty and VIP progression

Create a product program named **«مسیر رشد هوشمند فروشگاه من»**. The seller panel should eventually show the seller's current level, verified progress toward the next level, the requirements, and the additional capabilities that are actually available at that level.

Proposed level names:
- شروع / پایه
- VIP 1
- VIP 2
- VIP 3
- VIP 4

The exact level names, eligibility windows, thresholds and benefits are a design proposal, not a finalized public promise. A possible planning sequence to evaluate is an initial level at onboarding, followed by review milestones around month 1, month 2, month 4 and month 6. These intervals must be calibrated against development capacity, model cost and real seller activity before being shown as guaranteed dates.

Eligibility should combine:
- Time since verified activation.
- Meaningful use of the seller panel and marketing tools.
- Product catalogue completeness and freshness.
- Compliance with seller obligations and marketplace policies.
- Reliable order handling and evidence completion where orders exist.

Do not base progression only on sales volume. A small seller with low order volume but consistent, responsible participation must have a fair path to progress. Do not reward inactive accounts merely because time has passed.

Possible future benefits, only after they exist and pass testing, may include richer product-specific marketing drafts, more tailored content suggestions, basic performance insights, campaign planning assistance, and later more advanced analysis. Each level must unlock a real, defined capability; do not display fictitious locked features or imply that a capability is already available.

The purpose is to reward sustained participation and help sellers grow, not to trap them. Sellers must retain access to their own lawful business data and receive clear notice of the terms.

## 7. Rina's incremental development after V1 launch

Development of Rina should begin as soon as V1 is released, while the pilot is operating. Work should be delivered in small increments so that the team can improve the product during the period before sellers reach later milestones.

Operating sequence:
1. Launch the verified V1 baseline with the small, useful marketing assistant that is genuinely ready.
2. Collect seller feedback and usage evidence; identify the most valuable next capability.
3. Implement one bounded improvement at a time.
4. Add tests for correctness, tenant isolation, permissions, cost limits and failure handling.
5. Enable the capability only after verification.
6. Update the VIP progression benefits only when the corresponding capability is available.
7. Continue this cycle; do not attempt a complete AI upgrade in one expensive project.

A level's elapsed-time milestone must never automatically enable an unbuilt feature. If a seller reaches a milestone before the relevant feature is ready, show the real status honestly and do not promise a fixed delivery date.

## 8. Acquisition of the first 10 sellers

Use founder-led, low-cost and personalized outreach to suitable home-based and small online businesses. The working idea discussed is a daily target of up to 50 relevant direct messages across the founder and willing helpers, but this is a planning ceiling to test, not a guaranteed platform allowance or a reason to send spam.

Outreach rules:
- Personalize messages and contact businesses that plausibly fit the pilot.
- Explain that the pilot seller panel is free and describe exactly what is included.
- Do not promise guaranteed sales, guaranteed customers or guaranteed marketing results.
- Do not automate cold outreach in V1.
- Respect Instagram and other platform rules, account limits, opt-outs and user requests not to be contacted.
- Start at a sustainable pace, monitor warnings/restrictions and response quality, and reduce volume if deliverability or account health is affected.
- Track outreach, replies, qualified interest, onboarding completion and activation without collecting unnecessary personal data.

The initial offer should communicate a real benefit: a free storefront and access to the marketplace pilot, with clear conditions and no hidden subscription. Commission terms must be disclosed before acceptance.

## 9. Commercial model and cost discipline

Current V1 direction:
- Seller panel, seller storefront and marketplace participation are free; RINOVYX earns commission on eligible marketplace-attributed sales under the approved contract.
- Rina has a free, bounded base tier for all sellers and an optional paid professional subscription for advanced/high-cost capabilities only after those capabilities are implemented, tested and costed.
- Rina subscription is never required to register, manage the seller panel, list products or participate in the marketplace.
- Free-tier quotas, professional-tier quotas and subscription pricing remain undecided until actual text/image inference, storage and delivery costs are measured.
- No upfront paid advertising budget.
- Keep AI and infrastructure costs near zero or within verified cash flow.
- Prefer Iranian/rial-compatible providers where technically and commercially suitable; do not commit to expensive GPU purchases or high fixed monthly inference costs before demand and revenue are proven.
- Reinvest a controlled portion of actual collected revenue into Rina and platform improvements only after operating, payment and refund obligations are accounted for.

Commission rates, attribution rules, refunds, payment evidence and settlement timing must follow the latest separately approved finance decisions and contracts. Do not infer or hardcode rates from brainstorming examples in this document. Resolve conflicts against the current finance policy before implementation.

## 10. V1 boundaries and deferred scope

Unless separately approved, keep the following out of V1:
- Automated social publishing.
- Automated cold DMs or unsolicited promotional messages.
- Automated promotional messaging to buyers.
- Claims that a view or click definitively caused a purchase without verified attribution evidence.
- A full customer/seller referral commission and payout program.
- A comprehensive referral fraud platform.
- A large, advanced public SEO/search program beyond the minimum discovery needed for the pilot.
- Multiple specialized AI agents or a complex multi-agent system.
- Expensive model hosting or GPU acquisition before financial validation.

The aim is a complete, trustworthy basic transaction and seller experience, not a broad but fragile feature set.

## 11. Architecture and implementation rules

- Work only in the existing `hamidyaghobi70-beep/infinyx` repository.
- Preserve the existing modular-monolith architecture and current approved identity/character contracts.
- Do not introduce Cloudflare services, Workers, configuration or dependencies; Cloudflare is not part of the approved project architecture.
- Before implementation, inspect the current branch, PR, relevant modules, migrations, API routes, UI and tests. Produce a gap list tied to actual files and behavior.
- Extend existing seller, catalogue, storefront, order, payment-evidence and marketing capabilities; avoid duplicate systems and speculative rewrites.
- Preserve authenticated API boundaries, tenant isolation, forced RLS where applicable, least-privilege authorization, audit evidence, idempotency and bounded resource use.
- Keep AI tools allowlisted and tenant-bound. Model output is untrusted input; validate tool arguments and all business-critical data in application code.
- Use explicit cost budgets, quotas, timeout limits and safe handling of unknown provider outcomes.
- Do not execute production migrations, deploy, activate Rina in production, merge PRs or release without the required verification and explicit owner authorization.
- A document or a passing unit test alone does not prove production readiness.

## 12. Delivery sequence and acceptance gates

| Stage | Work | Acceptance evidence |
|---|---|---|
| A — V1 readiness | Verify seller onboarding, store/catalogue, discovery, orders, payment evidence and core security boundaries | Relevant automated tests, database/RLS checks, authenticated browser flow and documented gaps |
| B — 10-store pilot | Onboard qualified sellers, issue storefront links, test seller sharing and real order handling | Verified seller activation and end-to-end evidence; no unsupported sales claims |
| C — Rina baseline | Enable only the bounded marketing drafts and catalogue-grounded assistance that are implemented | Provider round-trip test, cost/timeout controls, tenant isolation and seller review |
| D — Growth levels | Design VIP requirements and panel progress display | Approved eligibility policy, clear terms, tested level calculations and no fictional benefits |
| E — Incremental upgrades | Deliver one Rina capability at a time | Capability-specific tests, security/cost verification and release approval before unlock |
| F — Expansion decision | Review pilot economics and seller feedback | Evidence-based decision; no automatic expansion of V1 scope |

Use explicit implementation states:
- PROPOSED
- DESIGNED
- IMPLEMENTED
- TESTED
- VERIFIED
- APPROVED FOR RELEASE

Never describe a capability as implemented, available or released unless its corresponding evidence exists.

## 13. Current repository context and immediate next work

At the time this document is added, PR #324 is a Draft, open and unmerged. Its description states that Rina conversation is disabled by default and lists remaining integration, provider, migration, CI, database and browser verification gates. This document does not waive those gates.

Immediate next work:
1. Keep this product direction as the source of truth for the seller growth/VIP and staged Rina roadmap.
2. Review the current PR and implementation against the requirements above; do not assume the requirements are already implemented.
3. Produce a file-level gap matrix with priority, dependencies, tests and estimated operating cost.
4. Implement only the highest-priority V1 gaps that fit the 10-store pilot.
5. Keep the VIP schedule and benefits internal planning until they are validated and ready to be communicated accurately to sellers.

---

**Merge authorization:** NOT GRANTED  
**Release authorization:** NOT GRANTED  
**Production activation authorization:** NOT GRANTED  
**Finance rates finalized by this document:** NO  
**VIP dates/benefits finalized by this document:** NO


## 14. Mandatory seller orientation before entering the panel

Before a new seller can enter the operational seller panel for the first time, provide a dedicated onboarding step titled **«راهنمای فروشگاه من و مسیر رشد آن»**. The seller must be able to read the complete, plain-language explanation, review the applicable seller terms and commission policy, and explicitly acknowledge them before continuing. Do not hide material terms in marketing copy or imply guaranteed customers or guaranteed sales.

The orientation should explain, in seller-centered language:

1. **My online shop:** the seller receives a dedicated storefront, product pages, a shareable store link and a QR code when available.
2. **The shared marketplace:** customers who arrive at this store may also discover other stores and products in the RINOVYX marketplace. The seller remains clearly identified as the responsible seller for their own products and fulfilment.
3. **Free panel and commission:** the seller panel has no mandatory subscription for the pilot. The applicable commission, what counts as an attributed sale, payment timing, refunds/complaints and seller responsibilities must be shown plainly before acceptance.
4. **My store's marketing assistant:** describe the currently available capabilities accurately. Use the seller-facing phrase «بازاریاب فروشگاه من» where suitable. Do not describe unbuilt capabilities as available, promise a sales result, or frame future capability development as a defect in the platform.
5. **Store growth levels:** explain that the store's growth path may include levels such as VIP 1, VIP 2 and later levels. Progress is assessed against published, understandable criteria that may include sustained meaningful activity, catalogue quality, responsible order handling, policy compliance and verified performance. Do not say that sales alone guarantee an upgrade, and do not publish level benefits until they are real and available.
6. **Sharing my store:** show practical examples for sharing the seller's own store link: Instagram bio, story link sticker, posts/reels (with “link in bio” where appropriate), customer messages where permitted, other business profiles and QR materials.
7. **RINOVYX updates:** invite the seller to follow the official RINOVYX Instagram account for marketplace news, tips and feature announcements. Provide the verified official profile link once confirmed.

### UX and acceptance requirements

- Present this orientation as a clear, readable onboarding page or short guided sequence before the first panel entry; do not make it an unreadable wall of text.
- Include a concise summary, expandable full explanations, and links to the actual seller agreement, privacy notice and commission policy.
- Require an explicit acknowledgement checkbox for having read and understood the seller terms and the key commercial conditions; record the accepted policy/version and timestamp in the server-side audit record.
- Do not treat following the Instagram account as a legally binding acceptance condition or block access based on an unverifiable follow status. Make it a prominent, friendly call to action and explain its benefit. If a future verified integration can confirm follows lawfully and reliably, reconsider only through a separate product/privacy review.
- Allow the seller to revisit this guide from the panel at any time.
- Do not expose the panel until mandatory identity, account and other approved activation checks have passed; reading this guide is not a substitute for KYC or seller eligibility checks.
- Keep the wording honest: seller ownership refers to their dedicated storefront and catalogue, not ownership of the RINOVYX marketplace or its underlying infrastructure.

### Suggested seller-facing opening copy

**«فروشگاه آنلاین خودت را بساز و رشدش بده»**

«در RINOVYX یک صفحه اختصاصی برای معرفی فروشگاه و محصولاتت داری. می‌توانی لینک فروشگاه خودت را با مشتریانت به اشتراک بگذاری و از بازارچه‌ای استفاده کنی که فروشگاه‌های کوچک و خانگی را کنار هم قرار می‌دهد. ابزارهای بازاریابی و مسیر رشد فروشگاهت بر اساس فعالیت واقعی، کیفیت ارائه محصولات و عملکردت ارزیابی می‌شوند. شرایط همکاری، کمیسیون و مسئولیت‌ها را در این راهنما بخوان؛ بعد از تأیید آن‌ها می‌توانی وارد پنلت شوی.»

This copy is a starting point for UX writing, not a substitute for the full commercial/legal terms. The exact official Instagram URL must be verified before it is displayed.


## 15. Rina's tiered VIP capability ladder — founder direction

Rina must also have a visible, progressive VIP capability ladder. This is an extension of the seller's **«مسیر رشد هوشمند فروشگاه من»**, not a second AI agent, a separate runtime, or a paywall on basic seller participation.

### Tier structure

- **پایه / شروع:** available to every activated pilot seller at no charge. Bounded product-grounded Q&A, basic listing improvement, product descriptions and simple captions within strict quotas.
- **VIP 1:** earned through verified seller activity and quality. Unlock only the first additional Rina capabilities that have actually shipped and passed tests (for example, more tailored product copy and structured presentation suggestions).
- **VIP 2:** earned through sustained quality and responsible store operations. Unlock only implemented improvements such as product-specific promotional planning and richer channel-ready draft variations.
- **VIP 3:** later progression for consistently maintained stores. May unlock measured performance summaries and more contextual marketing recommendations once reliable data and the relevant analytics capability exist.
- **VIP 4:** highest earned level, reserved for stores with sustained, verified quality and readiness. May unlock advanced planning/analysis only when the capability is implemented, costed, permissioned and verified.

### Progression and fairness rules

1. Rina's VIP level follows the seller/store's verified growth level; there must not be a conflicting, independently awarded Rina rank.
2. Promotion is based on a balanced assessment of meaningful activity, catalogue completeness/freshness, policy compliance, order handling where orders exist, and verified results. Sales volume alone is not a gate; elapsed time alone never grants VIP.
3. Each tier must have published, understandable eligibility criteria, a visible progress explanation and an appeal/correction path. Do not expose opaque AI-only scoring as the final decision.
4. Do not downgrade a seller for low demand or low sales outside their control. Any restriction for policy violations must be evidence-based, proportionate, explained and reviewable.
5. A tier unlocks only a capability that is already implemented, tested, costed and enabled for that seller. Never show fictional tools, guaranteed outcomes or future features as current benefits.
6. Keep per-tier model usage, image generation, storage and provider spend bounded by server-side quotas and durable usage accounting. Unknown provider outcomes must not cause blind retries or double charges.
7. The base tier remains useful and free. VIP progression is earned through store quality and responsible participation, not purchased rank.
8. If a future optional paid professional add-on is considered, it must be separate from earned VIP status, clearly priced, opt-in, and limited to real incremental costs/capabilities. Payment must never replace the quality/eligibility rules for earned VIP levels.
9. Do not set public quotas, subscription prices, fixed promotion dates or numerical score thresholds until pilot usage, provider prices and operating costs have been measured and approved.
10. In the RM10 pilot, implement the level model and truthful entitlement display first; keep higher-tier capabilities disabled until each has its own acceptance tests and cost approval.

### Acceptance criteria

- One authoritative seller/store growth-level record determines both the seller's displayed VIP level and Rina's entitlement tier.
- Backend authorization enforces entitlements; hiding controls in the UI is not sufficient.
- Every Rina request checks tenant, current store level, capability entitlement, quota and usage reservation before provider dispatch.
- Cross-tenant tests prove that one seller cannot inspect or consume another seller's Rina tier, quota, history or outputs.
- Level changes and entitlement decisions are auditable, explainable and idempotent.
- Downgrade, suspension, appeal and recovery behavior are tested.
- The seller panel clearly distinguishes **available now**, **earned but not yet released**, and **not yet eligible** capabilities.
- No automatic publication, unsolicited messaging, ad spend, price/stock changes, refunds or money movement are introduced by VIP status.

**Decision status:** tiered Rina VIP direction accepted for RM10 design and implementation. Exact thresholds, quotas, benefits per level and any optional paid add-on remain unfinalized pending pilot evidence and cost validation.
