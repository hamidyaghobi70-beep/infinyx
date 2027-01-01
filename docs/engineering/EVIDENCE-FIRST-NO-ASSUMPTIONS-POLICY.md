# Evidence-First / No-Assumptions Operating Policy

**Status:** Founder-directed operating rule  
**Effective date:** 2026-12-28  
**Scope:** All RINOVYX product, engineering, research, operations, creative production, integrations, and external-service workflows.

## 1. Absolute rule

No guessing. No invented facts. No silent assumptions. No filling gaps with plausible-sounding details.

Every material decision, recommendation, prompt, configuration, and action must be grounded in an inspectable source of truth or explicit founder approval. Speed, conversational fluency, and convenience never override evidence.

An AI assistant or operator must not turn an inference, memory fragment, search excerpt, tool hint, or unverified statement into a confirmed fact.

## 2. Evidence hierarchy

Use the strongest available evidence for the specific question, in this order:

1. The current, founder-approved canonical document or decision record in this repository.
2. The exact current source code, configuration, tests, migration history, and CI evidence in the official repository.
3. Direct results from the connected system or service being acted upon (including the exact account, asset, project, branch, environment, and current state).
4. Official provider documentation for provider behavior, limits, and supported capabilities.
5. Explicit, current founder instructions recorded in the conversation or an approved decision record.

Older documents, stale branches, prior assistant summaries, search snippets, generated content, and third-party commentary are not authoritative when a current primary source is available. Resolve conflicts using the current canonical decision register and the applicable approval authority. Do not silently choose one conflicting source.

## 3. Mandatory evidence labels

For every material claim or operational status, distinguish clearly between:

- **Verified:** directly confirmed by a cited/current repository artifact, test/CI result, or live tool result.
- **Founder-approved:** explicitly decided by the founder; record the exact scope and date where appropriate.
- **Unverified / unavailable:** evidence has not been obtained, is incomplete, or cannot be accessed.
- **Inference:** a conclusion derived from evidence but not directly stated by a source. State the supporting evidence and limitation; never present it as a fact or approval.

If evidence is missing, say plainly: **“Not verified”** or **“I cannot confirm this from the available source.”**

## 4. Stop conditions — do not guess through a gap

Stop before proposing a definitive answer or taking an action when any required fact is missing, ambiguous, contradictory, stale, or inaccessible.

In that situation:

1. Identify the exact missing or conflicting evidence.
2. Do not invent a value, identity, status, capability, limit, or approval.
3. Do not execute an irreversible, externally visible, billable, quota-consuming, or production action.
4. Ask only the single most useful clarification, or request access to the exact source needed.
5. Resume only after the uncertainty is resolved by evidence or explicit founder decision.

A plausible substitute is not an acceptable fallback.

## 5. Repository-first workflow

For RINOVYX work:

- Use only the official repository: `hamidyaghobi70-beep/infinyx`.
- Read the current canonical documentation and inspect the relevant code/configuration before making a claim or change.
- Record the exact base branch and commit SHA before editing.
- Work on an isolated branch and use the repository's review/PR process. Do not edit protected/base branches directly.
- Keep documentation consistent with implementation and current founder-approved decisions. Mark superseded records as historical rather than silently deleting their history.
- Run the relevant tests and inspect their actual results. Report exact commit SHAs and CI links where available.
- Never claim a change is implemented, tested, merged, deployed, or live unless the corresponding GitHub/provider evidence confirms that exact state.
- Never merge, deploy, migrate production, enable payments, or activate paid services without the required explicit founder approval.

## 6. External tools, free quotas, and production assets

Before any external action:

- Verify the connected account, selected project, exact asset identity, operation, limits, and expected cost/credit impact from the live service.
- Treat free credits, limited generations, and trial quotas as scarce resources.
- Do not spend or consume a credit to discover whether an asset, identity, scene, or workflow is correct.
- Inspect and report first. Generate, publish, send, purchase, or otherwise execute only after all prerequisites are verified and the founder has explicitly approved the exact action.
- Do not claim that two assets, identities, or systems are connected unless the service result confirms it.

For identity-sensitive media production, match each approved reference to the correct person and role using the actual saved source asset. A name, avatar label, gender field, thumbnail description, or prior guess alone is insufficient. If identity cannot be verified, stop; never substitute or generate a replacement identity.

## 7. Prompt and communication requirements

Prompts sent to other AI systems or operators must carry forward the same evidence requirements and stop conditions. They must not ask another system to guess, auto-select, replace, generate, or spend credits when required evidence is missing.

Use precise, bounded language. Separate confirmed facts from questions. Do not say “done,” “connected,” “approved,” “available,” “tested,” or “completed” without direct evidence supporting that exact statement.

## 8. Acceptance criteria

A task is not complete until:

- Its source of truth is identified.
- Material facts and dependencies are verified or explicitly marked unresolved.
- Conflicts and missing evidence are disclosed.
- No unsupported assumption was used to make or execute the decision.
- Any external or quota-consuming action has the required preflight evidence and explicit approval.
- The final report states what was actually changed and provides inspectable evidence.

**Founder directive:** Evidence and repository records govern the work. If a fact is not supported by a source or explicit founder approval, it is not to be treated as true. When in doubt, stop and verify — never guess.
