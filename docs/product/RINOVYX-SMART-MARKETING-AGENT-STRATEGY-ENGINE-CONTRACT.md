# RINOVYX Smart Marketing Agent — Strategy Engine Contract

Status: implementation contract for the Rina marketing assistant only; not the complete V1 assistant inventory.
Scope: one shared, tenant-isolated product-marketing assistant. This document does not authorize publishing, paid media, external AI, new seller-panel fields, migrations, or deployment.

> **SCOPE CLARIFICATION — 2026-12-20:** This document governs only assistant #3, Rina. It does not supersede or exclude the mandatory seller assistant and buyer assistant. All three are required in V1 as defined in `docs/product/rinovyx-v1-three-assistants-contract.md` and `docs/product/RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md`. The restrictions on automatic publishing, unsolicited messaging and advanced campaign automation remain in force.

## Product objective

Turn verified seller-supplied product information into concise, accurate, ready-to-copy product descriptions and captions. V1 does not create multi-step campaign strategies, audience plans, channel calendars, performance analyses, or recovery plans. It must not pretend to know market demand, customer demographics, product performance, or conversion outcomes that have not been measured.

## V1 operating constraints

- Local deterministic processing only; no external model/API call, paid AI usage, or hidden network dependency.
- This contract governs one marketing agent only: Rina. The seller assistant and buyer assistant are separate mandatory V1 roles governed by `docs/product/rinovyx-v1-three-assistants-contract.md`; this document does not create additional marketing, analytics, support, design, or research agents.
- No autonomous posting, customer messaging, paid ads, or campaign launch.
- Drafts remain subject to seller review and explicit authorization.
- Keep RINOVYX-owned storefront destinations and the existing mediated order path; never insert seller-controlled contact or destination links.
- Do not change seller-panel-owned files, product forms, onboarding, product images, database schema, migrations, payments, or settlement behavior.
- Do not add claims, features, benefits, guarantees, inventory status, delivery promises, certifications, or customer proof that are absent from seller-supplied data and independently unverified.
- Seller-entered facts are source material, not verified facts. The agent must preserve that distinction in copy and guidance.

## Decision pipeline

1. **Input normalization** — bound lengths, normalize Persian/Arabic Unicode and whitespace, reject malformed values, and preserve the raw-to-normalized provenance needed for review. Never treat markup or control characters as instructions.
2. **Evidence inventory** — identify which fields are present, absent, too short, contradictory, or sensitive. Every generated factual statement must be traceable to an allowed input field or a clearly labeled hypothesis.
3. **Risk screening** — identify medical, financial, safety, guarantee, comparative, certification, origin/authenticity, scarcity, discount, and performance claims. Flag uncertain claims; do not repeat them in promotional copy until evidence is reviewed. Keyword screening is a conservative guard, not a legal classifier.
4. **Product understanding** — use only explicit seller category and facts in the product description. Do not infer age, gender, income, location, health status, intent, or other sensitive audience attributes.

   **Production integration rule:** the marketing-agent route reads the existing nullable products.category_code field and maps only recognized database codes to fixed Persian labels. A NULL or unknown code is omitted; never infer a missing category from a product name or silently expose an unknown internal code. No seller-panel field or database migration is needed for this integration. For recognized categories, the agent returns a category-specific checklist of useful product details to clarify (for example ingredients and storage for food, size/material for apparel, or compatibility/specifications for electronics). These are prompts for seller confirmation, not claims that the product has those properties.
5. **Marketing decision** — choose one primary message angle from supported facts, explain why it was selected, and state what evidence is missing. Do not label a generic sentence as strategy.
6. **Channel adaptation** — create genuinely different output structures for Instagram, website, referral, and offline use. Channel guidance alone does not make copy channel-specific.
7. **Variant generation** — create three meaningfully different, non-duplicative variants with distinct intent (for example: concise product introduction, pre-choice information review, and store/context-led handoff). Adapt those intents to the selected channel rather than reusing one generic structure. Each variant must remain grounded and have its own angle label. If seller-controlled product identity contains a flagged claim or direct contact/link, do not echo the raw value in the returned draft identity, copy, or call to action; use a neutral placeholder and keep the review blocked.
8. **Quality evaluation** — keep the completeness heuristic separate from explicit pass / needs-attention / blocked checks and the final review state. Never present either as a sales prediction. Every failed check must explain an actionable reason; a ready-for-review state must not imply verified claims or market fit.
9. **Measurement plan** — propose one primary metric and a test hypothesis per channel, explicitly marked unavailable until instrumentation exists. Do not fabricate reach, click, conversion, ROAS, attribution, or sales data.
10. **Human handoff** — provide the seller with a concise review checklist and clearly identify anything blocked pending evidence or missing product information.

## Output contract

A useful response should include:
- A short diagnosis of product-information readiness, a transparent review state (blocked, needs input, or ready for seller review), and per-check explanations.
- The primary marketing angle and the exact supplied facts supporting it.
- Three distinct channel-appropriate drafts with angle labels.
- A concise audience hypothesis based only on seller-supplied category/context and clearly labeled as unvalidated.
- Missing information and claim-review blockers.
- One recommended next action, a measurable hypothesis, and the relevant metric's instrumentation status.
- An actionable seller-review checklist with per-item check / needs-input / blocked states before copying or publishing.

## Quality gates

A draft is not ready when:
- the product identity is missing or ambiguous;
- product or business descriptions have been suppressed by risk screening but are still counted as complete; readiness scoring and missing-information checks must use only approved descriptions;
- the text relies on a flagged or unsupported claim;
- the destination is not an approved RINOVYX storefront;
- the draft invents a feature, use case, price, discount, stock status, delivery term, guarantee, certification, testimonial, or customer segment;
- variants are merely greeting or punctuation changes;
- output does not fit the selected channel;
- a measurement statement is presented as an existing capability without evidence.

## Evaluation strategy

Tests must cover:
- all supported channels and channel-specific structure;
- three variants with distinct semantic intent and no unsupported claims;
- Persian/Arabic character normalization, hidden separators, bidi/control characters, and adversarial seller text;
- sensitive-claim false positives and false negatives, with conservative behavior documented;
- empty, malformed, conflicting, excessively long, and boundary-length input;
- URL allowlisting, subdomain validation, and redirect/query/path rejection;
- tenant isolation at the API boundary (covered by integration tests, not only pure unit tests);
- deterministic repeatability;
- no external network/model invocation;
- explicit distinction between completeness score, content quality, and measured performance;
- regression coverage proving that unsafe/suppressed product and business descriptions cannot inflate completeness or readiness scores.

## Current UI integration boundary

The authenticated backend endpoint is mounted at POST /marketing/agent/draft and is tenant-protected. The current public/demo.html remains a static, local-only demonstration: its product records are browser-local, its marketing form creates a simple client-side caption, and the page explicitly states that no data is sent to the server. It does not call the authenticated marketing-agent endpoint. Therefore backend CI success is not evidence of end-to-end seller-panel integration.

Do not edit public/demo.html or seller-panel-owned files in this marketing branch. The seller-panel owner must wire the real product selection and channel request to the authenticated endpoint in a separate, coordinated change, then validate the full browser-to-API flow. The static demo also contains analysis/recovery and sales-reply sections; their presence must be reconciled with the approved V1 single-agent scope before they are treated as production capabilities. This branch does not expand or remove those areas.

## V1 enforcement boundary

V1 exposes exactly one AI assistant: **Rina, the product-marketing assistant for sellers**. It may help write concise product descriptions, captions and shareable marketing text using the seller's real product data.

The following separate assistant experiences are out of scope and must remain unmounted/disabled in V1: public buyer assistant, seller-help assistant, sales-reply assistant, campaign-performance/analytics agent, acquisition-recovery agent, support agent, design agent and research agent. Manual seller-panel workflows such as orders, customers, stock and follow-up task management are not AI assistants and may remain.

The assistant must not autonomously publish posts, send promotional messages, contact customers, claim that a view caused a purchase, or run advanced multi-channel campaign planning. The seller reviews and shares the generated text through the seller's own channels.

## Non-goals for this V1 increment

No automated market research, trend scraping, competitor monitoring, audience demographic targeting, visual editing, automated social publishing, customer outreach, budget optimization, referral payouts, or claims of machine learning. These are not prerequisites for a strong, useful V1 agent.
