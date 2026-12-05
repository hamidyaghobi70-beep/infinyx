# RINOVYX Store Operations Dashboard — MVP Contract

## API endpoint
- `GET /store/dashboard?tenantId=...`
- Requires a verified authenticated principal, active tenant membership, `report.read`, tenant-scoped transaction, forced PostgreSQL RLS and privacy-minimized audit.
- Returns a read-only operational snapshot. It does not mutate business data.

## Dashboard sections
- Store context: configured IANA timezone and selected currency metadata.
- Customer pipeline: active leads, active customers, and records created in the last 30 days.
- Catalogue: active product count.
- Order workflow: draft, confirmed, fulfilled and cancelled counts.
- Recorded Order totals: grouped by currency and limited to confirmed/fulfilled Orders. Draft and cancelled Orders are excluded. These are recorded Order amounts, not proof of payment, collected revenue, cash flow or profit.
- Follow-ups: open, overdue and due in the next seven days, plus up to eight upcoming tasks.
- Recent Orders: up to eight latest records with status and recorded total.

## UI prototype
- `public/index.html` is the first RINOVYX-branded, responsive, Persian RTL dashboard shell, using the repository's existing static HTML delivery path; no frontend framework or build tool was introduced.
- It includes navigation anchors for overview, orders, customers, products and follow-ups, KPI placeholders, order workflow, recorded-total disclaimer, follow-up empty state and recent-order table.
- The UI intentionally shows em dashes and explicit disconnected/empty states. It does not invent demo metrics, customer records, orders, dates or currency values.
- The page is a visual prototype only. It does not submit mutations, collect credentials, call an unmounted endpoint, or claim that authenticated data is available.
- Navigation links move to sections on the same page; no create/edit/archive/order actions are represented as working controls.

## Frontend data mapping when secure integration is approved
- KPI cards: `customers.activeLeads`, `customers.activeCustomers`, `products.activeProducts`, `followUps.open`.
- Order workflow: `orders.draft`, `orders.confirmed`, `orders.fulfilled`, `orders.cancelled`.
- Recorded totals: `orders.recordedTotals[]`, grouped by the returned currency code; retain the payment/revenue disclaimer.
- Follow-up queue: `followUps.upcoming[]`, displaying customer name, title and due instant only.
- Recent orders: `recentOrders[]`, displaying status, exact decimal text, currency and timestamp.
- Render date/time labels using `store.timezone`; do not infer a timezone from browser locale.
- Treat monetary values as decimal strings, not JavaScript floating-point numbers.

## Calculation and privacy rules
- Monetary aggregation uses PostgreSQL numeric sums over integer minor-unit values; serialization is exact decimal text with the Store currency exponent. No floating-point arithmetic or rounding.
- Dates are returned as UTC instants. Clients display calendar labels and due dates using the Store's configured IANA timezone.
- Follow-up cards include title and customer display name but omit private notes, email and phone.
- The dashboard does not infer payments, profit, conversion attribution, commissions, inventory or marketing performance.
- All data remains tenant-scoped. Cross-tenant selectors are never treated as authorization.

## Integration and operational gates
- Before connecting this page, the default app must mount the authenticated BFF/session boundary and a protected API router; the tenant selector must come from trusted authenticated context, never from an arbitrary browser-controlled tenant ID.
- The database runtime role, provider configuration, external key management, migrations and least-privilege grants must be explicitly approved and provisioned. None is assumed by this UI work.
- Add browser-level/API integration tests for authenticated loading, 401/403/404/503 states, tenant isolation, empty datasets, timezone formatting and exact money display before enabling real data.
- Mutation controls belong to the separately authorized Store/customer/product/order APIs and must not bypass their permission and audit boundaries.

## Operational limits
- This is a private UI prototype and API contract, not a production-ready mounted business application or public deployment.
- Migrations 023–026 remain source-only until separately approved and applied to a database.
- The dashboard router is not mounted in the default runtime.
- PR #143 remains Draft/Open/Unmerged; no merge, release or deployment is implied.
