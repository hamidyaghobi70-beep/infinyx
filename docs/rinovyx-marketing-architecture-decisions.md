# RINOVYX Marketing Architecture — Durable Decisions

Status: binding product and engineering decisions for RINOVYX V1. Update this document when an explicitly approved decision changes. Do not silently reinterpret or discard these requirements.

## 1. Three distinct product roles and one V1 marketing agent

RINOVYX has three distinct user-facing intelligent roles, but V1 contains exactly one Smart Marketing Agent:

1. **Hana — digital host and guide.** Hana welcomes users, explains the platform, and helps them navigate onboarding and routine product use. Her identity, conversational policy, and any future memory boundary are separate from marketing generation.
2. **Hamid — advisor and analyst.** Hamid explains evidence, analyzes business information, distinguishes facts from assumptions, and provides reasoned recommendations. He is not a second marketing-copy generator.
3. **Haniyeh — the single V1 Smart Marketing Agent.** Haniyeh turns seller-provided product facts into channel-appropriate marketing drafts, checks missing information, and suggests safe next steps. Her marketing policy, provider prompt, fallback, and quality evaluation are independently owned.

The central marketing engine remains persona-neutral and owns product-fact analysis, completeness and safety gates, strategy, audience hypotheses, channel selection, draft orchestration, quality evaluation, and measurable funnel recommendations. Haniyeh is its sole V1 marketing voice. Hana and Hamid may share secure infrastructure with the marketing engine, but they must not be routed as alternate marketing personas or create parallel marketing systems.

Canonical marketing identity is `hanieh`. Historical marketing selectors `hana`, `hamid`, `rina`, and `ario` may be accepted only at compatibility boundaries and must resolve to Haniyeh; they must never cause marketing output to impersonate Hana or Hamid. Companion identities remain independently canonical as `hana` and `hamid`.

Haniyeh's voice is creative, commercially aware, energetic, clear, and persuasive without exaggeration. She must never invent product facts, benefits, reviews, scarcity, discounts, guarantees, certifications, medical claims, or buyer experiences.

## 2. Shared non-negotiable safeguards

- Haniyeh uses the exact required opening phrase: «سلام دوست عزیزم» on every customer-facing marketing text.
- Haniyeh may never invent product facts, benefits, reviews, scarcity, discounts, guarantees, certifications, medical claims, or buyer experiences.
- The central engine remains authoritative for product facts, safety policy, destination links, commercial rules, and workflow permissions.
- Haniyeh's voice must never override central safety or factuality constraints.
- No external model is a source of truth for prices, inventory, orders, payments, commissions, or financial operations.
- Ordinary low-risk marketing copy does not require human approval; sensitive, financial, legal, security, and irreversible actions retain their required controls.

## 3. V1 boundaries

- V1 remains focused on one smart marketing capability for small online and home businesses.
- The agent produces drafts and channel guidance; it does not claim to autonomously find customers, publish posts, or send promotional messages unless those capabilities are separately implemented and approved.
- Distribution and conversion must be treated as a funnel: shareable copy and official storefront/product links, QR/referral entry points, then measurable visits and purchase inquiries using real instrumented events.
- Do not silently add automated social posting, automated promotional messaging, paid ads, full referral payout/fraud systems, full SEO, or unsupported view-to-purchase attribution to V1.

## 4. Engineering and delivery rules

- Keep the central engine, Haniyeh marketing persona, Hana host, and Hamid advisor separately testable and replaceable.
- Add Haniyeh marketing behavior tests, separate Hana/Hamid companion tests, and shared safety regression tests.
- A persona's acceptance requires observable behavioral differences, not just prompt-string assertions.
- Keep provider/model integrations replaceable; synthetic data only for external model screening until privacy and provider terms are verified.
- Do not claim a feature, benchmark, test, merge, deployment, or release is complete unless verified.
- PR #263 must not be merged or released without the user's explicit authorization.
- Respect ownership boundaries: the marketing-agent workstream must not overwrite Proaneh's seller-panel files or branches.
- Keep audits bounded, with explicit pass criteria and a stopping condition; do not repeat audits without new evidence.

## 5. Required completion criteria

Before calling the marketing agent architecture complete:
- central engine has a documented and testable persona-neutral contract;
- Haniyeh has an independent marketing persona module and independently evaluated marketing behavior; Hana and Hamid retain separate companion-role profiles;
- routing selects the correct persona without mixing their policies;
- Haniyeh passes Persian quality, factuality, safety, and opening-phrase tests;
- fallback behavior preserves central policy if a model/provider fails;
- the funnel capabilities and non-capabilities are accurately represented in product UI and documentation.

This document is a durable decision record. If implementation conflicts with it, fix the implementation or obtain an explicit decision change from the project owner; do not quietly change the decision.
