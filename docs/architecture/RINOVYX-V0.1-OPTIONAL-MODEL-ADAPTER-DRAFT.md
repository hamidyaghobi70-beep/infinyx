# RINOVYX V0.1 Optional Model Adapter — Draft

Status: IMPLEMENTATION DRAFT — NOT ENABLED

The V0.1 agent baseline remains deterministic and local. The optional
OpenAI-compatible adapter is isolated behind the existing `ModelPort`
interface and is not constructed or called by the application runtime.

## Guardrails implemented in the adapter

- HTTPS endpoints only; endpoint credentials, query strings and fragments are rejected.
- API key is sent only in the Authorization header and is never included in errors.
- Per-request input-token ceiling (maximum 4,096; prompt character length is conservatively bounded to the configured ceiling), output-token ceiling, bounded timeout and caller deadline.
- Maximum two concurrent calls per process.
- Per-process daily request and total-token ceilings; each request reserves its full
  configured input and output token ceilings before dispatch, preventing concurrent
  requests from overspending the configured token ceiling.
- Provider responses must report both prompt and completion token usage; actual usage
  is checked against the per-request limits before the response is accepted.
- Provider responses without explicit completion-token usage are rejected.
- Invalid, empty or oversized output is rejected.
- Provider HTTP errors fail closed; no automatic retry is performed.

## Important limitation

The daily ceilings are process-local and reset on UTC date boundaries. They are
not a durable financial cost ledger and do not coordinate across multiple
instances or survive process restarts. They must not be represented as a
monetary spend cap. Token ceilings are not equivalent to currency ceilings;
provider-specific input/output pricing, currency conversion where relevant,
and durable shared spend enforcement are required before activation. Before enabling a provider in a pilot, add shared durable
usage accounting, provider-specific pricing configuration, per-tenant limits,
and a kill switch with operational monitoring.

## Activation boundary

No provider URL, API key, model name, customer data, or provider account has
been configured or activated by this change. The runtime continues using the
existing local-only agents and disabled model port. A separate integration
change must explicitly inject the adapter into an approved agent workflow and
must preserve seller review before any customer-facing action.
