# RINOVYX Store Operations Dashboard — MVP Contract

## Endpoint
- `GET /store/dashboard?tenantId=...`
- Requires an authenticated principal, active tenant membership, `report.read`, tenant-scoped transaction, forced PostgreSQL RLS and privacy-minimized audit.
- Returns a read-only operational snapshot. It does not mutate business data.

## Dashboard sections
- Store context: configured IANA timezone and selected currency metadata.
- Customer pipeline: active leads, active customers, and records created in the last 30 days.
- Catalogue: active product count.
- Order workflow: draft, confirmed, fulfilled and cancelled counts.
- Recorded Order totals: grouped by currency and limited to confirmed/fulfilled Orders. Draft and cancelled Orders are excluded. These are recorded Order amounts, not proof of payment, collected revenue, cash flow or profit.
- Follow-ups: open, overdue and due in the next seven days, plus up to eight upcoming tasks.
- Recent Orders: up to eight latest records with status and recorded total.

## Calculation and privacy rules
- Monetary aggregation uses PostgreSQL numeric sums over integer minor-unit values; serialization is exact decimal text with the Store currency exponent. No floating-point arithmetic or rounding.
- Dates are returned as UTC instants. Clients display calendar labels and due dates using the Store's configured IANA timezone.
- Follow-up cards include title and customer display name but omit private notes, email and phone.
- The dashboard does not infer payments, profit, conversion attribution, commissions, inventory or marketing performance.
- All data remains tenant-scoped. Cross-tenant selectors are never treated as authorization.

## Operational limits
- This is a dashboard API contract, not a mounted production page or public deployment.
- Migration 023–026 remain source-only until separately approved and applied to a database.
- The router is not mounted in the default runtime.
