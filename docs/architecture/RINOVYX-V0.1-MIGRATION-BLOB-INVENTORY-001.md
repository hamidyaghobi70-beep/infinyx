# RINOVYX V0.1 — Migration Inventory and Blob Reconciliation

Status: AUDIT ONLY — NOT AN EXECUTION PLAN

Captured from complete Git trees (`truncated=false`) on the following exact commits:

- Hybrid revenue: `c7f6ab093f926425d10f1df61841e370bb15dc75`
- Buyer checkout: `4b42cd613c59662be856e33e2552d3b369a2d567`
- Product/media: `5e43574f687e6316b242ee1476aa6a8e8df19432`
- Subscription adapter: `f2ba7e3360e1b822ac6e84df674579c3eabe4926`

The table lists each migration path and the first 12 characters of its Git blob SHA in each source tree. A dash means the path is absent from that tree. Equal blob IDs indicate byte-identical file content for the compared paths.

| Migration path | Hybrid | Buyer | Media | Subscription |
|---|---|---|---|---|
| `migrations/001_initial_tenant_schema.cjs` | 9eec3188f68d | 9eec3188f68d | 9eec3188f68d | 9eec3188f68d |
| `migrations/002_membership_lifecycle.cjs` | 1ea87ea996f7 | 1ea87ea996f7 | 1ea87ea996f7 | 1ea87ea996f7 |
| `migrations/003_tenant_invitations.cjs` | 285a54ab48b5 | 285a54ab48b5 | 285a54ab48b5 | 285a54ab48b5 |
| `migrations/004_internal_identity_foundation.cjs` | 53019abbfac8 | 53019abbfac8 | 53019abbfac8 | 53019abbfac8 |
| `migrations/005_internal_user_membership_mapping.cjs` | efa8dc86ad72 | efa8dc86ad72 | efa8dc86ad72 | efa8dc86ad72 |
| `migrations/006_web_sessions.cjs` | 10ee70c6cf06 | 10ee70c6cf06 | 10ee70c6cf06 | 10ee70c6cf06 |
| `migrations/007_web_login_transactions.cjs` | c916840b65ee | c916840b65ee | c916840b65ee | c916840b65ee |
| `migrations/008_external_identity_lifecycle.cjs` | b9f82255782c | b9f82255782c | b9f82255782c | b9f82255782c |
| `migrations/009_identity_security_transactions.cjs` | 75bcb0f16cc9 | 75bcb0f16cc9 | 75bcb0f16cc9 | 75bcb0f16cc9 |
| `migrations/010_external_identity_link_workflow.cjs` | 33ef2bfb9492 | 33ef2bfb9492 | 33ef2bfb9492 | 33ef2bfb9492 |
| `migrations/011_external_identity_unlink_audit.cjs` | 3f9fd4a70c6e | 3f9fd4a70c6e | 3f9fd4a70c6e | 3f9fd4a70c6e |
| `migrations/012_user_account_security_lifecycle.cjs` | ebf3a1ea4b09 | ebf3a1ea4b09 | ebf3a1ea4b09 | ebf3a1ea4b09 |
| `migrations/013_account_session_revocation_outbox.cjs` | fd4fbb78a1f7 | fd4fbb78a1f7 | fd4fbb78a1f7 | fd4fbb78a1f7 |
| `migrations/014_account_recovery_workflow.cjs` | 49091c3b1e29 | 49091c3b1e29 | 49091c3b1e29 | 49091c3b1e29 |
| `migrations/015_database_owned_session_revocation_completion.cjs` | 3113233b1006 | 3113233b1006 | 3113233b1006 | 3113233b1006 |
| `migrations/016_durable_session_refresh_reservation.cjs` | 54838cb6af5c | 54838cb6af5c | 54838cb6af5c | 54838cb6af5c |
| `migrations/020_security_audit_events.cjs` | 640b5980156b | 640b5980156b | 640b5980156b | 640b5980156b |
| `migrations/021_append_only_tenant_membership_audit.cjs` | e7eb372e811b | e7eb372e811b | e7eb372e811b | e7eb372e811b |
| `migrations/022_api_rate_limit_counters.cjs` | 517d062c0576 | 517d062c0576 | 517d062c0576 | 517d062c0576 |
| `migrations/023_rinovyx_store_profile_and_products.cjs` | daf304a555d1 | daf304a555d1 | daf304a555d1 | daf304a555d1 |
| `migrations/024_rinovyx_customers_and_leads.cjs` | d9175aee4a06 | d9175aee4a06 | d9175aee4a06 | d9175aee4a06 |
| `migrations/025_rinovyx_customer_follow_ups.cjs` | 85c16675ab61 | 85c16675ab61 | 85c16675ab61 | 85c16675ab61 |
| `migrations/026_rinovyx_orders.cjs` | 13d297fbbf7f | 13d297fbbf7f | 13d297fbbf7f | 13d297fbbf7f |
| `migrations/027_rinovyx_workspace_directory_rls.cjs` | 35865c3b1bf3 | 35865c3b1bf3 | 35865c3b1bf3 | 35865c3b1bf3 |
| `migrations/028_authenticated_tenant_bootstrap.cjs` | 9e5b8c594a97 | 9e5b8c594a97 | 9e5b8c594a97 | 9e5b8c594a97 |
| `migrations/029_rinovyx_marketing_campaigns.cjs` | aed74ca6ee44 | aed74ca6ee44 | aed74ca6ee44 | aed74ca6ee44 |
| `migrations/030_rinovyx_daily_settlement_ledger.cjs` | 20ede2166c70 | 20ede2166c70 | 20ede2166c70 | 20ede2166c70 |
| `migrations/030_rinovyx_lead_conversion_tracking.cjs` | a71e9dd72a9e | — | — | a71e9dd72a9e |
| `migrations/031_rinovyx_settlement_idempotency_guards.cjs` | b14ef5620223 | b14ef5620223 | b14ef5620223 | b14ef5620223 |
| `migrations/032_rinovyx_commission_disputes.cjs` | ecca5d64ecfc | ecca5d64ecfc | ecca5d64ecfc | ecca5d64ecfc |
| `migrations/033_rinovyx_financial_adjustments.cjs` | 1a768cc9aef4 | 1a768cc9aef4 | 1a768cc9aef4 | 1a768cc9aef4 |
| `migrations/034_rinovyx_store_commission_rate_rules.cjs` | 859e6ec25f2a | 859e6ec25f2a | 859e6ec25f2a | 859e6ec25f2a |
| `migrations/035_rinovyx_suspension_cutoff_reference.cjs` | b4ec1c7a359a | b4ec1c7a359a | b4ec1c7a359a | b4ec1c7a359a |
| `migrations/036_rinovyx_disputed_statement_amounts.cjs` | 642c217a820b | 642c217a820b | 642c217a820b | 642c217a820b |
| `migrations/037_rinovyx_payment_submitter_separation.cjs` | af62fdf4a388 | af62fdf4a388 | af62fdf4a388 | af62fdf4a388 |
| `migrations/038_external_identity_session_revocation_boundary.cjs` | a29aabf254b8 | a29aabf254b8 | a29aabf254b8 | a29aabf254b8 |
| `migrations/039_platform_staff_authorization.cjs` | 56726612a26d | 56726612a26d | 56726612a26d | 56726612a26d |
| `migrations/040_security_audit_merchant_suspension_reason.cjs` | 1f5f1f3ebdb3 | — | — | 1f5f1f3ebdb3 |
| `migrations/041_rinovyx_order_payment_receipts.cjs` | e453b09f14a4 | — | — | e453b09f14a4 |
| `migrations/042_rinovyx_commission_suspension_outbox.cjs` | 8574ad2acf69 | — | — | 8574ad2acf69 |
| `migrations/042_rinovyx_free_active_product_capacity.cjs` | — | 86c89486ba68 | 86c89486ba68 | — |
| `migrations/043_rinovyx_commission_suspension_outbox_guards.cjs` | 4386e1193817 | — | — | 4386e1193817 |
| `migrations/043_rinovyx_product_taxonomy.cjs` | — | ebe8d04b8db9 | ebe8d04b8db9 | — |
| `migrations/044_rinovyx_category_commission_policy.cjs` | — | 3a9adff6c2cf | 3a9adff6c2cf | — |
| `migrations/044_rinovyx_commission_suspension_outbox_claim_guards.cjs` | de8e416a7e88 | — | — | de8e416a7e88 |
| `migrations/045_rinovyx_commission_suspension_outbox_lease_tokens.cjs` | 3f53ea3dfe52 | — | — | 3f53ea3dfe52 |
| `migrations/045_rinovyx_net_merchandise_commission_basis.cjs` | — | cbd8e738f22e | cbd8e738f22e | — |
| `migrations/046_rinovyx_buyer_checkout_payment_evidence.cjs` | — | 8682454ba364 | 8682454ba364 | — |
| `migrations/046_rinovyx_commission_suspension_outbox_claim_recovery.cjs` | 3ba175368ce7 | — | — | 3ba175368ce7 |
| `migrations/047_rinovyx_buyer_capability_status.cjs` | — | 5bbab877e40f | 5bbab877e40f | — |
| `migrations/047_rinovyx_subscription_billing_foundation.cjs` | — | — | — | 49bb25e6c205 |
| `migrations/048_rinovyx_product_images.cjs` | — | — | e2cc34564968 | — |
| `migrations/049_rinovyx_buyer_receipt_upload.cjs` | — | — | d98dd9596a9b | — |
| `migrations/050_rinovyx_buyer_receipt_finance_review.cjs` | — | — | d51bf9fea4e3 | — |

## Findings

- Inventory counts: hybrid 44; buyer 42; media 45; subscription 45.
- Paths with differing presence or blob identity across source trees: 18.
- Duplicate numeric migration prefixes across distinct paths: `030` (030_rinovyx_daily_settlement_ledger.cjs, 030_rinovyx_lead_conversion_tracking.cjs); `042` (042_rinovyx_commission_suspension_outbox.cjs, 042_rinovyx_free_active_product_capacity.cjs); `043` (043_rinovyx_commission_suspension_outbox_guards.cjs, 043_rinovyx_product_taxonomy.cjs); `044` (044_rinovyx_commission_suspension_outbox_claim_guards.cjs, 044_rinovyx_category_commission_policy.cjs); `045` (045_rinovyx_commission_suspension_outbox_lease_tokens.cjs, 045_rinovyx_net_merchandise_commission_basis.cjs); `046` (046_rinovyx_commission_suspension_outbox_claim_recovery.cjs, 046_rinovyx_buyer_checkout_payment_evidence.cjs); `047` (047_rinovyx_buyer_capability_status.cjs, 047_rinovyx_subscription_billing_foundation.cjs).
- The two `030` files in the hybrid/subscription lineage are distinct files with distinct purposes. With the pinned `node-pg-migrate 7.6.1`, the previously reviewed ordering is deterministic by filename; the duplicate prefix alone is not evidence of a migration-ledger collision. The separate defect was that the migration-check script omitted `030_rinovyx_lead_conversion_tracking.cjs`, addressed on the dedicated validation branch.
- The buyer/media lineage assigns 042–047 to product capacity, taxonomy, commission policy/basis and buyer checkout/capability; the media lineage then adds 048–050 for images, buyer receipt upload and finance review.
- The hybrid/subscription lineage assigns 042–046 to commission-suspension outbox evolution; subscription adds 047 for subscription billing.
- Therefore the two lineages cannot be concatenated as-is: 042–047 are semantically and structurally occupied by different migration families. The migration names alone are not a safe renumbering plan. The earlier proposed sequence remains withdrawn.
- OFG-02 migrations 047–049 are a third independent allocation and must be reconciled against the actual migration contents and dependencies before any numbering or merge decision.

## Hard gates

1. Do not rename or renumber migrations based only on filename prefixes.
2. Do not merge any of these divergent migration branches into a shared release line until a single authoritative migration lineage is designed and reviewed.
3. Do not run migrations against a connected or production database during this audit.
4. Keep media and subscription writes fail-closed until independent scanner and payment-verifier trust boundaries are implemented and tested.
5. This inventory is evidence of source-tree composition, not proof that any migration has run in any database.


## Security review notes from exact media migration source

Reviewed the media-lineage source migrations and the hardened validation branch:
- Baseline migration 048 originally granted `infinyx_app` EXECUTE on `rinovyx_transition_product_image_scan`. The hardened branch removes that grant, revokes EXECUTE from `infinyx_app`, and assigns function ownership to `infinyx_rinovyx_media_executor`, a `NOLOGIN`, `NOBYPASSRLS`, non-superuser role.
- Baseline migration 049 originally granted the app role EXECUTE on `rinovyx_buyer_record_clean_receipt`. The hardened branch revokes that EXECUTE privilege and direct INSERT on the buyer receipt/review-event tables; the function is owned by a separate `NOLOGIN`, `NOBYPASSRLS` executor role.
- This is intentionally fail-closed: the migration hardening does not itself provision an independent scanner or verifier identity, attestations, object storage, or a production upload route. Upload/scan/receipt acceptance must remain unavailable until those controls exist and have negative integration tests.

## External build check investigation

At the reviewed commits, the repository tree contained no `wrangler`, Cloudflare Worker configuration, or Worker source paths, and the repository's `ci.yml` did not declare a Cloudflare/Workers build step. Nevertheless, GitHub reported an external check named `Workers Builds: infinyx` with Cloudflare dashboard build-detail links on the validation commits. The connected GitHub read interface did not expose the external build logs or the configuration that registered this check. Its cause is therefore unresolved. No Cloudflare setting was changed, and no deployment was initiated by this audit.
