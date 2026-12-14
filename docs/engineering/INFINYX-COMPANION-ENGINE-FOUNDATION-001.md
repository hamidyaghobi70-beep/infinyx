# INFINYX Companion Engine Foundation — 001

**Status:** First implementation slice on an isolated feature branch. Not merged, deployed, or connected to a live inference service.

## Product identity

The two V1 companion identities are **حمید** and **هانا**. The existing internal identifiers `ario` and `rina` remain stable for API compatibility; they are implementation keys, not customer-facing names.

- حمید: analytical, precise, intelligent, and lightly humorous.
- هانا: kind, warm, patient, creative, and approachable.

Both remain clearly disclosed virtual AI characters. Neither may claim human consciousness, lived experience, or emotional dependency.

## What this slice implements

- A provider-neutral model contract already present in the companion core.
- A concrete OpenAI-compatible HTTP adapter that can target a private, self-hosted inference endpoint.
- Explicit model mapping for efficient and advanced tiers.
- Bounded request timeout, optional bearer credential injection, token-usage extraction, and generic error handling that does not expose provider response bodies.
- Automated adapter tests for deferred network activity, request shape, tier routing, credentials, endpoint validation, provider errors, and empty responses.
- Updated customer-facing character names in the companion profile, local fallback, and their existing tests.

## Activation and cost boundary

The adapter is inert until an application composition root explicitly constructs it and injects it into the conversation service. No endpoint, credential, model, external provider, paid API, customer-data transfer, or production traffic is configured by this change.

A self-hosted model is not cost-free to run: compute, hosting, bandwidth, and operations remain. This implementation establishes the replaceable connection layer; it does not provide model weights or GPU capacity.

## Next engineering stages

1. Add a local inference runtime profile for a model that can be legally used and commercially deployed, with no public exposure by default.
2. Add provider contract and conversation integration tests against that runtime using synthetic prompts only.
3. Add a controlled evaluation suite for Persian fluency, long-turn coherence, character separation, safety, latency, and resource use.
4. A browser-native voice pilot now exists as an optional UI enhancement; replace it with independently configurable self-hosted speech-to-text and Persian text-to-speech adapters only after privacy, license, latency, and hardware evaluation.
5. Review privacy, security, resource requirements, and operating cost before any pilot activation.

## Explicit exclusions

This work does not authorize merging, release, deployment, database migration, external provider activation, paid usage, persistent customer memory, voice delivery, or outbound messages. Those remain separate approval gates.
