# RINOVYX Marketing & Customer Acquisition Agent — Advanced V0.1 Design

**Status:** DRAFT — NOT APPROVED  
**Product:** RINOVYX V0.1  
**Scope:** Architecture and implementation requirements for the first revenue-focused marketing agent  
**Branch:** feature/rinovyx-autonomous-customer-acquisition

## 1. Mission

Operate as a store-scoped growth operator that helps each merchant discover qualified demand, create and test marketing assets, manage permitted customer conversations, convert interest into attributable orders, and learn from outcomes. The agent is not an unrestricted autonomous advertiser.

The product outcome is a measurable revenue loop:

Market understanding → audience hypotheses → compliant acquisition → qualified opportunity → customer support/conversion → attributable order → commission evidence → learning.

## 2. Advanced capabilities

### 2.1 Store Growth Memory
Maintain a tenant-isolated, versioned memory of store profile, products, approved claims, brand voice, audience hypotheses, campaign history, objections, conversion outcomes, and lessons. Every memory item must carry source, timestamp, confidence, retention class, and tenant/store ownership. Support correction and expiry; never train or expose one store's private memory to another.

### 2.2 Customer & Opportunity Intelligence
Score opportunities using transparent, explainable signals: product fit, explicit intent, recency, engagement context, availability, and merchant-defined qualification rules. Keep a separate confidence value and reason codes. Do not infer or use sensitive traits, scrape private profiles, or create hidden sensitive-personal-data segments. Treat a score as prioritization, not a guarantee of purchase.

### 2.3 Growth Experiment Lab
Generate controlled variants of copy, creative briefs, offers, landing messages, and audience hypotheses. Define one primary metric and guardrail metrics before each experiment. Use minimum sample and duration rules; report uncertainty and avoid declaring winners from tiny samples. Experiments remain drafts until approved for publication or spend.

### 2.4 Content Studio
Generate platform-appropriate captions, content calendars, story/reel scripts, creative briefs, and localized Persian/English/Arabic variants. Validate product facts, price, stock, discounts, delivery promises, and legal claims against merchant-approved data. Flag unsupported claims rather than inventing them. Provide preview and approval workflow.

### 2.5 Customer Recovery & Follow-up
Detect eligible abandoned conversations, unanswered inquiries, and dormant customer relationships from authorized first-party records. Propose helpful, frequency-capped follow-ups with opt-out and quiet-hour rules. Do not send unsolicited bulk messages or bypass Meta messaging permissions and platform policies.

### 2.6 Public Competitive Intelligence
Summarize only lawfully accessible public competitor information and market signals. Attach source and observation date, distinguish fact from inference, and produce differentiation opportunities. No login bypass, private-group extraction, scraping prohibited by platform terms, or copying competitor creative.

### 2.7 Budget & Campaign Guard
Forecast campaign efficiency from connected performance data, identify pacing anomalies, and recommend budget allocation. Hard budget caps, campaign objectives, and allowed geographies must be merchant-approved. No campaign launch, bid/budget increase, or spend commitment without explicit approval. Enforce a kill switch and spend alerts.

### 2.8 Attribution & Revenue Feedback
Track campaign/content/source identifiers through permitted links and store events. Connect qualified opportunities to orders only with defensible evidence. Store attribution model/version, evidence, confidence, and dispute state. Never claim causal lift from last-click correlation alone. Use only eligible, finalized sales evidence for downstream commission calculations.

### 2.9 Agent Quality & Cost Controller
Route deterministic tasks to ordinary code and rules; call language models only for tasks requiring semantic understanding or generation. Cache safe reusable outputs, apply per-store and global token budgets, redact secrets/PII from logs, and expose cost per qualified opportunity and attributable order.

## 3. Operating loop

1. Read authorized store/product/performance data.
2. Detect a business question or growth opportunity.
3. Form a hypothesis and explain its evidence and uncertainty.
4. Draft content, audience, offer, or follow-up proposal.
5. Run policy, factuality, tenant-boundary, and budget checks.
6. Request approval for externally visible or spend-bearing actions.
7. Execute only through approved official APIs and scoped permissions.
8. Record outcomes, attribution evidence, and costs.
9. Update store-scoped memory and recommend the next experiment.

## 4. Permission model

| Action | Default |
|---|---|
| Read connected analytics | Allowed only for authorized store scope |
| Analyze and forecast | Automatic |
| Draft content and campaigns | Automatic |
| Preview and recommend | Automatic |
| Publish posts or stories | Approval required until a separately approved policy exists |
| Send customer messages | Explicit permission, policy checks, opt-out and rate limits required |
| Launch ads or change spend | Explicit budget and campaign approval required |
| Change merchant products/prices | Not permitted by this agent |
| Issue refunds, collect payments, settle commission | Out of scope |
| Cross-store data access | Prohibited |

Approval is an auditable, time-bounded capability grant, not a general permission. Revocation must stop queued actions. All external side effects require idempotency keys, durable audit records, and clear outcome states including UNKNOWN_OUTCOME when provider confirmation is unavailable.

## 5. Required boundaries and dependencies

- Tenant isolation must be enforced at every query, job, cache key, memory lookup, tool invocation, and analytics result.
- The agent must not be activated until authenticated tenant context, authorization, audit persistence, secret handling, and revocation/kill-switch behavior are verified.
- Meta analytics connectivity (Facebook Ads, Facebook Insights, Instagram Insights) is read/analysis access only; it does not imply publishing, messaging, or ad-management permissions.
- All Meta actions must use official APIs, granted scopes, platform review requirements, and applicable policies.
- External provider calls must pass through a scoped adapter/gateway; no unrestricted model or agent tool access.
- No production deployment, public launch, paid provider activation, or real-customer messaging is authorized by this design.

## 6. V0.1 delivery sequence

**P0 — Safe foundation:** tenant-scoped store context, permission registry, durable audit, provider capability registry, kill switch, cost limits.

**P1 — Read and reason:** analytics ingestion, store/product understanding, growth memory, explainable opportunity scoring, performance reports.

**P2 — Draft and experiment:** content studio, campaign proposals, experiment definitions, preview and approval queue.

**P3 — Controlled execution:** only after security review and separate authorization, enable approved publishing, messaging, or campaign actions through official APIs.

**P4 — Revenue learning:** verified attribution, conversion feedback, cost per qualified opportunity, cost per attributable order, and merchant-facing growth recommendations.

## 7. Acceptance criteria

- Cross-tenant isolation tests cover data, caches, memory, jobs, logs, and provider calls.
- Every recommendation includes evidence, confidence, and a reason code.
- Every external side effect is permission-checked, approval-linked where required, idempotent, and auditable.
- Revoking a permission blocks queued and future actions.
- Budget caps and kill switch are tested.
- Opt-out, quiet hours, frequency caps, and messaging eligibility are tested before messaging is enabled.
- Attribution records expose model, evidence, confidence, and dispute state.
- AI cost and operational cost are measurable per store.
- Tests prove no public posting, customer messaging, ad spend, payment, or settlement occurs in read-only/draft mode.

## 8. Explicit non-goals for V0.1

No autonomous unrestricted social engagement, bulk unsolicited outreach, scraping private user data, sensitive-trait targeting, self-approving ad spend, guaranteed sales prediction, autonomous pricing, refunds, payment handling, commission settlement, or cross-store learning from identifiable merchant/customer data.

**Founder decision required:** approve this design and each external execution capability separately. Until then, status remains DRAFT — NOT APPROVED and all external side effects remain disabled.
