# INFINYX Assistant MVP — Revenue-First Product Plan

**Status:** Product proposal recorded for Founder review  
**Version:** 0.1  
**Planning principle:** Small first product, credible foundations, fast market learning  
**Target markets:** B2B and B2C  
**Recommended market-entry sequence:** B2B-first validation, B2C-ready product architecture  
**Document type:** Product planning only; not an implementation authorization

## 1. Executive direction

INFINYX Assistant is the first proposed commercial product built on the INFINYX platform direction. It should help a person or a small team turn a natural-language request into an organized, reviewable outcome.

The first release must not attempt to be a universal autonomous agent. It should deliver a narrow, repeatable job exceptionally well:

1. Understand a user's request.
2. Help structure the work into a useful response or task.
3. Prepare a draft or proposed action.
4. Ask for confirmation before consequential external actions.
5. Keep a clear record of the result and its status.

**Commercial thesis:** Start with a focused workflow for a small business or team where saved time and clearer execution are easy to recognize. Validate willingness to pay with a small number of real prospects before broadening the product. Keep the underlying experience suitable for an individual user so a B2C offer can follow without creating a separate core.

## 2. Target customers and initial positioning

### 2.1 B2B — initial validation focus

Initial customer profile:
- Small businesses, independent professionals, and small teams.
- Repetitive knowledge-work tasks that currently happen through chat, documents, and manual follow-up.
- A decision-maker who can evaluate a small paid pilot.

Candidate jobs to validate:
- Turn meeting notes or rough instructions into action lists.
- Draft routine customer or team communications for human review.
- Summarize user-provided business material.
- Prepare recurring status updates from information explicitly supplied by the team.
- Organize requests and track task status.

Positioning hypothesis: **A practical team assistant that turns scattered requests and notes into clear drafts, tasks, and follow-through.**

Do not assume these jobs are validated. Interview prospective users and select one high-frequency, high-friction workflow before implementation.

### 2.2 B2C — supported from the beginning, marketed after validation

Initial customer profile:
- Individuals who need help organizing personal work, planning tasks, summarizing their own material, and drafting text.

Candidate jobs:
- Break a goal into manageable tasks.
- Organize notes and personal to-dos.
- Draft and revise everyday non-sensitive text.
- Summarize material the user provides.
- Track a small set of personal tasks.

Positioning hypothesis: **A personal assistant that turns thoughts and notes into an organized next step.**

B2C should reuse the same assistant capabilities and core contracts. It may have a simpler personal workspace, onboarding, limits, and pricing.

## 3. Product promise and first-use journey

The MVP promise is not “AI that can do everything.” It is:

> Tell INFINYX Assistant what you need to get done; receive a useful draft, plan, or task list that you can review and move forward.

Happy-path journey:
1. User signs in and enters a personal or team workspace.
2. User submits a request or user-provided material.
3. Assistant returns a structured answer, draft, or proposed task list.
4. User reviews, edits, and confirms any task creation or supported action.
5. User can revisit the result and see task status or recent activity.

The assistant must be transparent when it is proposing, drafting, or actually performing an action. It must not imply that an external action occurred when it only generated a suggestion.

## 4. MVP scope

### 4.1 Must-have capabilities

| Capability | B2C | B2B |
|---|---|---|
| Assistant conversation | Yes | Yes |
| Structured response and text drafting | Yes | Yes |
| Summarize user-provided content | Yes | Yes |
| Create, edit, and complete basic tasks | Yes | Yes |
| View task status and recent activity | Yes | Yes |
| Personal workspace | Yes | — |
| Team workspace | — | Yes |
| Invite/manage a small number of team members | — | Only after secure membership controls are ready |
| Shared team tasks and explicitly shared material | — | Only after tenant and authorization boundaries are proven |

### 4.2 Release-critical quality

- Clear onboarding and first useful result.
- Predictable error states and user-visible action status.
- Basic usage limits and cost monitoring.
- Privacy notice, data-use explanation, and user-controlled deletion process appropriate to the release.
- Safe handling of user-provided content; no use of real sensitive data in development/test fixtures.
- Authentication and authorization appropriate to the actual deployment.
- No cross-user or cross-tenant data exposure.
- Human confirmation for consequential external actions.
- Basic support and feedback path.

### 4.3 Explicitly out of scope for the first MVP

- General-purpose autonomous agent execution.
- Multi-agent orchestration.
- Large integration marketplace.
- Broad third-party write access or unattended external actions.
- Custom foundation model training.
- Complex enterprise administration and custom role builders.
- Native mobile applications before web-product validation.
- Advanced analytics or elaborate dashboards.
- Claims of enterprise readiness, hard cancellation, exactly-once execution, or production-grade recovery without evidence.

## 5. Shared product architecture: one core, two experiences

B2B and B2C should not become two independent products. Reuse the same assistant interaction, task model, policy boundaries, and observability approach, while keeping personal and team data scopes distinct.

Conceptual product layers:

- **Experience:** personal workspace and team workspace.
- **Assistant interaction:** request intake, response composition, task proposal, confirmation, result display.
- **Task capability:** create, update, complete, and list tasks within authorized scope.
- **Context and memory:** explicitly scoped, user-visible, consent-aware context; avoid implying unlimited or permanent memory.
- **Model/provider boundary:** provider-neutral interface where practical; track latency, failures, and cost.
- **Security and data boundaries:** authenticated identity, server-authoritative authorization, tenant isolation for team data, and least privilege.
- **Operations:** usage metering, error reporting, audit-relevant events, backup and recovery appropriate to the deployment.

This is a product-level target, not a declaration that the current Stage 4 implementation already satisfies these properties.

## 6. Monetization hypotheses

Pricing and quotas are experiments, not approved commitments.

### 6.1 B2B

Potential first offer:
- A short, tightly scoped paid pilot for one team and one validated workflow.
- Follow with a simple per-workspace or per-seat subscription if repeat usage and value are demonstrated.

Potential plan structure:
- **Team:** core assistant, shared workspace, basic task flow, bounded usage.
- **Business:** higher usage, additional administration and support, only when those capabilities are implemented and verified.

Do not sell security, compliance, availability, integrations, or administrative controls that are not demonstrably available.

### 6.2 B2C

Potential first offer:
- Free trial or limited free tier to reduce adoption friction.
- Paid individual tier for higher usage or clearly valuable additional capabilities.

Potential plan structure:
- **Free:** bounded assistant usage and basic task workflow.
- **Pro:** higher usage and additional convenience features after cost and retention are understood.

No final prices, quota numbers, or billing provider are selected in this document.

## 7. Revenue-first validation plan

### Step 1 — Problem discovery

Conduct a small set of conversations with prospective small-business users and individuals. Ask about recent real tasks, current workarounds, frequency, time cost, failure points, and existing spend. Avoid leading with a feature pitch.

Output:
- One selected B2B workflow.
- One secondary B2C use case.
- Evidence of urgency and a reachable buyer/user.
- A short list of explicit non-goals.

### Step 2 — Concierge prototype

Before building a broad product, test the workflow with a simple prototype and human-reviewed outputs where appropriate. Use synthetic or user-authorized non-sensitive examples. Do not collect unnecessary sensitive data.

Success evidence:
- Users complete the target workflow.
- Users return to use it again.
- Users can explain the value in their own words.
- At least some qualified prospects express concrete willingness to pay or enter a paid pilot discussion.

### Step 3 — Narrow MVP

Build only the validated end-to-end workflow, task tracking, basic workspace experience, and essential safety/operations controls. Keep the first release web-first unless customer evidence justifies another channel.

### Step 4 — Paid pilot and learning

Offer a limited-scope pilot to a small number of B2B customers. In parallel, invite a small B2C cohort to test the personal experience. Record activation, repeat use, completion, support burden, inference cost, and payment conversion.

### Step 5 — Expand based on evidence

Expand only the workflow or market segment with demonstrated retention and willingness to pay. Revisit pricing and limits using observed cost-to-serve and customer value.

## 8. Success metrics

### Product activation
- Sign-up to first useful assistant result.
- Time to first useful result.
- Percentage of users who create or complete a task.
- Percentage of proposed tasks accepted or edited.

### Engagement and retention
- Weekly active individuals.
- Weekly active teams.
- Repeat use of the target workflow.
- 7-day and 30-day retention, interpreted by cohort and use case.

### Commercial
- Qualified B2B conversations.
- Pilot conversion and paid pilot revenue.
- B2B renewal/continuation.
- B2C free-to-paid conversion.
- Revenue per account and support cost.

### Quality and unit economics
- Successful workflow completion rate.
- User-reported usefulness.
- Response latency and error rate.
- Model/infrastructure cost per successful workflow.
- Gross margin estimate at observed usage.
- Safety, privacy, and authorization incidents (target: zero).

Do not optimize vanity metrics such as raw message volume without evidence of user value.

## 9. Delivery sequence and gates

| Phase | Deliverable | Exit condition |
|---|---|---|
| P0 — Discovery | Validated problem brief | One narrow workflow and reachable buyer/user selected |
| P1 — Prototype | Demonstrable end-to-end flow | Target users can complete the workflow and give actionable feedback |
| P2 — MVP | Small web product | Release-critical security, privacy, reliability, and cost controls verified |
| P3 — Pilot | Limited B2B pilot and B2C cohort | Repeat use and willingness-to-pay evidence collected |
| P4 — Monetization | First paid offer | A real customer pays for a clearly scoped outcome |
| P5 — Expansion | Evidence-led roadmap | Retention, value, and unit economics justify expansion |

Each phase requires its own scope and acceptance criteria. A phase plan is not blanket authorization to implement all later phases.

## 10. Governance, security, and relationship to Stage 4

This product plan is subordinate to the Founder-approved INFINYX Engineering Governance & Delivery Model.

- Founder/Owner retains final product, policy, and authorization decisions.
- Architecture and security decisions follow the approved governance roles and review gates.
- Implementation begins only after a separately scoped and explicitly authorized work item.
- No merge, release, or deployment is authorized by this product plan.
- The current Stage 4 status remains **HOLD**.
- H-01/H-02 and other recorded security/architecture blockers remain open until resolved with implementation evidence and review.
- The mandatory independent audit checkpoint documented in PR #103 remains in force before any DDL, migration, schema, or runtime implementation within its defined scope.
- The product roadmap must not bypass authentication, tenant isolation, data protection, audit, or resource-control requirements by labeling a feature “MVP.”
- For the earliest prototype, prefer synthetic data and avoid production credentials or real sensitive customer data.
- Any B2B shared workspace release requires proven server-side tenant authorization and isolation; a UI-only workspace distinction is insufficient.
- Any external side effect must be clearly disclosed and confirmed by the user until a separately reviewed authorization and execution contract permits otherwise.

## 11. Decisions intentionally left open

The following are not selected by this document:
- Exact first B2B vertical and workflow.
- Exact first B2C audience and use case.
- Model/provider and deployment topology.
- Frontend framework and product hosting.
- Billing provider, prices, free limits, and paid quotas.
- Initial customer geography and go-to-market channels.
- Data retention and deletion details beyond existing approved policy.
- Specific integrations.
- Numeric latency, concurrency, and usage targets.

These decisions should be made from discovery evidence and technical constraints, with owner approval where required.

## 12. Immediate next action

The next step is **product discovery, not broad implementation**:

1. Draft a one-page interview script for small-business prospects and individuals.
2. Identify one candidate B2B workflow and one B2C use case.
3. Conduct a small discovery batch.
4. Record evidence and choose one narrow workflow for a prototype.
5. Return to the Founder with the evidence, scope, cost assumptions, and a separate implementation proposal.

**Definition of near-term success:** one narrowly scoped assistant workflow that real users repeatedly find useful, with a credible path to the first paid pilot — while preserving the engineering and governance boundaries of INFINYX.
