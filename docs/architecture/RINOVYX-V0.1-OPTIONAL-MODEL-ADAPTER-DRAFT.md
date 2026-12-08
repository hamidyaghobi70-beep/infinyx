# RINOVYX V0.1 Optional Model Adapter — Draft

Status: IMPLEMENTATION DRAFT — NOT ENABLED

The V0.1 agent baseline remains deterministic and local. The optional
OpenAI-compatible adapter is isolated behind the existing `ModelPort`
interface and is not constructed or called by the application runtime.

## Guardrails implemented in the adapter

- HTTPS endpoints only; endpoint credentials, query strings and fragments are rejected. The endpoint hostname must exactly match a configured host allowlist; deployment egress controls must independently prevent private-network and metadata-service access.
- API key is sent only in the Authorization header and is never included in errors.
- Redirects are rejected; the Authorization header is not forwarded to redirect targets.
- Prompt payloads have an independent hard byte-size ceiling before tokenizer execution; this is a memory/CPU guard, not a token estimate.
- Input-token admission requires an injected, model-specific tokenizer/counting
  function that counts the provider-serialized input, including chat/message
  framing and template overhead. Counting prompt text alone is insufficient.
  UTF-8 byte length and JavaScript character length are not treated as reliable
  token-count upper bounds. The tokenizer implementation and version must match
  the configured provider/model before use.
- Output-token ceiling, bounded timeout and caller deadline.
- Provider response body is limited to a configurable maximum of 64 KiB by default
  (hard maximum 1 MiB), including streamed responses without Content-Length.
- Maximum two concurrent calls per process, enforced across UTC day rollover (not reset with daily budget buckets).
- Per-process daily request and total-token ceilings; each request reserves the
  tokenizer-reported input count plus its output ceiling before dispatch.
- Budget state is retained separately across UTC day boundaries while older-day
  requests remain in flight, so their final accounting is not erased by midnight reset.
- Provider responses must report both prompt and completion token usage; actual usage
  is checked against the per-request limits before the response is accepted.
- Provider responses without explicit usage, invalid JSON, empty output, oversized
  response bodies or oversized output are rejected.
- Provider HTTP errors fail closed and response bodies are cancelled; no automatic retry is performed.
- Once dispatch is attempted, missing/invalid usage conservatively consumes the
  full reservation because provider receipt and billing cannot be disproven.

## Important limitations

The daily ceilings are process-local and do not coordinate across multiple
instances or survive process restarts. They are not a durable financial cost
ledger and must not be represented as a monetary spend cap. The injected
tokenizer is a critical trusted dependency: it must be validated against the
provider's exact model/tokenizer version and must fail closed on uncertainty.
Token ceilings are not equivalent to currency ceilings; provider-specific
input/output pricing, currency conversion where relevant, and durable shared
spend enforcement are required before activation.

Before enabling a provider in a pilot, add shared durable usage accounting,
provider-specific immutable pricing configuration, per-tenant limits, a
platform kill switch and operational monitoring.

## Activation boundary

No provider URL, API key, model name, customer data, or provider account has
been configured or activated by this change. The runtime continues using the
existing local-only agents and disabled model port. A separate integration
change must explicitly inject the adapter into an approved agent workflow and
must preserve seller review before any customer-facing action.


## Network egress acceptance contract

Application URL validation and hostname allowlisting are not a complete SSRF defense. Before a provider is enabled, the deployment must route provider traffic through a controlled egress boundary that enforces all of the following:

- Resolve the approved hostname using a trusted resolver at connection time and reject every resolved address that is loopback, private, link-local, multicast, unspecified, reserved, IPv4-mapped private IPv6, or a cloud metadata/service address.
- Prevent DNS rebinding and time-of-check/time-of-use gaps by enforcing the address policy at the actual connection boundary, not only during an earlier application DNS lookup. The egress layer must validate the connected peer address.
- Permit outbound TLS only to explicitly approved provider hostnames and ports. Deny direct outbound access to arbitrary Internet hosts from the application runtime.
- Do not allow redirects, alternate protocols, proxy environment overrides, or caller-controlled endpoint values to bypass the egress policy.
- Keep API keys scoped to one provider endpoint and inject them from a secret manager. Never send credentials to an unapproved host.
- Emit security telemetry containing destination hostname, resolved/connected IP classification, allow/deny decision, and request correlation ID, but never credentials, prompts, customer content, or raw provider responses.

Required staging tests must cover public approved destinations, unapproved hosts, DNS answers that change between resolutions, mixed public/private DNS answers, IPv4 and IPv6 private ranges, link-local and metadata addresses, redirects, and proxy bypass attempts. Any uncertainty or egress-policy outage must deny provider dispatch.

The adapter's `allowedHosts` check is defense-in-depth only. It does not resolve or pin DNS, inspect the connected peer address, or independently prevent DNS rebinding. No provider activation is permitted until the deployment egress boundary is independently verified.
