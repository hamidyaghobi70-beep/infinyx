> **HISTORICAL COMPANION CONCEPT — NOT THE CURRENT THREE-ASSISTANT V1 CONTRACT (2026-12-20).** This document describes the earlier Ario/Rina character-companion concept. It must not be used to add Ario as a fourth V1 assistant or to replace the three mandatory roles: seller assistant, buyer assistant and marketing assistant (Rina). Current assistant scope and cost gates are defined in `docs/product/rinovyx-v1-three-assistants-contract.md` and `docs/product/RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md`. The no-paid-provider / zero-incremental-AI-spend principle remains compatible, but character-companion product scope is not part of the current V1 acceptance contract.

# RINOVYX V1 — Zero-Cost Companion Runtime Decision

## Decision

Ario and Rina are free for customers in V1, and their V1 conversation runtime must not incur per-token, per-request, or paid third-party model charges for RINOVYX.

The V1 baseline is a deterministic, local rule-based responder. It uses versioned character profiles, Persian text normalization, bounded intent patterns, and reviewed response templates. It does not call an LLM, external inference API, paid model gateway, or consumer AI account.

## Included in V1

- Distinct Ario and Rina voice for supported intents.
- Greetings, identity transparency, basic capabilities, casual check-ins, light jokes, thanks, farewells, supportive small talk, study prompts, and safe product-discovery guidance.
- Explicit fallback when an intent is not supported; no pretending to understand arbitrary prompts.
- Crisis and professional-domain routing language that does not impersonate a doctor, therapist, lawyer, or emergency service.
- Product price, stock, and seller claims only when a future approved integration supplies authoritative catalog data.
- Authenticated `POST /api/companion/turn` endpoint mounted behind the existing OIDC web-session and CSRF boundary.
- Customer chat page at `/companion`, using the existing `/auth/session` CSRF bootstrap and same-origin API request; no conversation history is persisted in browser storage.
- Restrictive page Content Security Policy with a same-origin external client script.
- Strict request allowlist, 4,000-character input bound, no-store response headers, and a dedicated 30 requests / 15-minute per-authenticated-account limiter backed by the shared PostgreSQL rate-limit table with a separate namespace. Family members sharing one network do not consume one another's allowance.
- Automated tests for voice distinction, Persian normalization, safety routing, product fact restraint, explicit fallback, authentication, validation, per-account rate-limit isolation, and rate-limiting behavior.

## Explicit non-goals

- No external LLM provider or paid inference in V1.
- No claim of open-ended, ChatGPT-level reasoning.
- No persistent memory, proactive messaging, voice, image generation, or web research in this baseline.
- No medical diagnosis, treatment prescription, legal opinion, or crisis intervention by a character.
- No customer conversation text sent to a third party by this local responder.
- No conversation persistence or history retrieval; each request is evaluated independently.

## Engineering and cost boundaries

The responder is a pure application module with no network or database dependency. The authenticated API adapter uses the verified principal supplied by the existing session middleware but does not store or log the message. It adds no model subscription or token-metered inference. It still consumes the ordinary compute already used by the RINOVYX application; therefore "zero cost" means zero incremental paid AI/model-provider cost, not literally zero server, hosting, or maintenance cost.

The endpoint is mounted only inside the authenticated API router. The parent API middleware enforces session authentication and CSRF before route handlers and JSON body parsing. The endpoint is not exposed as a public unauthenticated route.

The authenticated customer page and API client are implemented, but this remains a pre-release feature. Full CI, browser end-to-end, privacy, security, accessibility, and operational checks must pass before customer release. Do not configure or activate an external provider as part of V1.

## Future evolution

RINOVYX may improve character quality in later versions through separately approved evaluation and staged rollout. Any hosted model, external provider, customer-data transfer, paid usage, memory persistence, or proactive messaging requires a separate product, privacy, security, and budget decision.
