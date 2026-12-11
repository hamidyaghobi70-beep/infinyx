# RINOVYX Migration File Inventory and Git Blob Fingerprints

Status: read-only inventory. No migration was executed or modified.

Verified snapshots:
- **PR174 buyer head** — `4b42cd613c59662be856e33e2552d3b369a2d567` (42 migration files)
- **PR175 upload base** — `0c61a57bc3510816fc2f160342d2574193685806` (42 migration files)
- **PR175 upload head** — `67f89ca52b3e664c9eb99132f2930083829fc704` (46 migration files)
- **PR177 hybrid head** — `c7f6ab093f926425d10f1df61841e370bb15dc75` (44 migration files)
- **PR180 subscription head** — `2708f35403224275de2d672850431fcbec3fbfd3` (45 migration files)
- **OFG/PR189 shared base (historical snapshot)** — `800764693450ff7743c718b7a609af6d77f52a77` (47 migration files)
- **PR187 merged base** — `88fa12b827bf65abb8c3221f8058746a34bd361f` (47 migration files; same migration filename set as the historical OFG/PR189 snapshot)
- **PR189 reconciled head** — `6a044a949f36372ac820e72ffac2f69573fb5f8f` (47 migration files; same migration filename set)
- **PR194 reconciled head** — `950e7b93e137e40cb4c063dce80f27344eb264fe` (47 migration files; same migration filename set)

The identifiers below are Git blob SHA-1 values returned by GitHub for the exact file contents. They are content fingerprints, not database migration-ledger records. A matching filename with a different blob SHA means the source content differs and must be reconciled before integration.

Total unique migration filenames across the six original historical snapshots: **59**. The three subsequently verified pilot-line snapshots above retain the same 47 migration filenames as the historical OFG/PR189 snapshot; they do not add new migration filenames.

| Prefix | Migration filename | Git blob SHA | Snapshot presence |
|---|---|---|---|
| 001 | `001_initial_tenant_schema.cjs` | `9eec3188f68dbd51b53e68b04869d28794c1d1fd` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 002 | `002_membership_lifecycle.cjs` | `1ea87ea996f776f43b1353cfb0e65d8dbe2efc0e` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 003 | `003_tenant_invitations.cjs` | `285a54ab48b5ccb380e2dd38b84a529375d1b219` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 004 | `004_internal_identity_foundation.cjs` | `53019abbfac8ac6f8dc75174a885b513ba09629d` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 005 | `005_internal_user_membership_mapping.cjs` | `efa8dc86ad72018dad9fbd88f1afaf6bfd07ae76` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 006 | `006_web_sessions.cjs` | `10ee70c6cf06e7617e246a42fb2c8c47c3d59f78` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 007 | `007_web_login_transactions.cjs` | `c916840b65eec7636b14ae4ba8c5b2685f88cd48` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 008 | `008_external_identity_lifecycle.cjs` | `b9f82255782ca2ffc81855893a2ee9bd9c58e1c0` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 009 | `009_identity_security_transactions.cjs` | `75bcb0f16cc902df67159ddd5869de5e3bee2cb0` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 010 | `010_external_identity_link_workflow.cjs` | `33ef2bfb94926ba4a3b92254f26417e5a7c6de36` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 011 | `011_external_identity_unlink_audit.cjs` | `3f9fd4a70c6e99c40b327a99ebf133b28c403c7d` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 012 | `012_user_account_security_lifecycle.cjs` | `ebf3a1ea4b0909f2e19bcaec7cb2e4fd34fc2447` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 013 | `013_account_session_revocation_outbox.cjs` | `fd4fbb78a1f7c91bc53068668f58e5282f5b2ad8` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 014 | `014_account_recovery_workflow.cjs` | `49091c3b1e2931dd10a2c97598a9bc94818d4165` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 015 | `015_database_owned_session_revocation_completion.cjs` | `3113233b1006a1f2d4c12802c863e7c1c8056624` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 016 | `016_durable_session_refresh_reservation.cjs` | `54838cb6af5cb5805e76a0ae777fe418c7887cca` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 020 | `020_security_audit_events.cjs` | `640b5980156b18e047e963af23a5f727a504bc52` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 021 | `021_append_only_tenant_membership_audit.cjs` | `e7eb372e811bf254c0a2ff0857da2095d0590e7a` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 022 | `022_api_rate_limit_counters.cjs` | `517d062c0576380cee4c0fe87dae52e3b5743b31` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 023 | `023_rinovyx_store_profile_and_products.cjs` | `daf304a555d1996dc1f41c4fc96cca5347aa5c85` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 024 | `024_rinovyx_customers_and_leads.cjs` | `d9175aee4a065c18e3d7c4fbd9be23dbb9aaef7f` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 025 | `025_rinovyx_customer_follow_ups.cjs` | `85c16675ab61338036abd48a61a7971a3b7ad144` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 026 | `026_rinovyx_orders.cjs` | `13d297fbbf7f3ad932e2162936f38343c8a76a8d` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 027 | `027_rinovyx_workspace_directory_rls.cjs` | `35865c3b1bf30d0e430fd35b24f38ee49833ecd8` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 028 | `028_authenticated_tenant_bootstrap.cjs` | `9e5b8c594a97ca9ef6afe6c85d31bcc5fa43973b` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 029 | `029_rinovyx_marketing_campaigns.cjs` | `aed74ca6ee4469c77a8f40f676ede3d7ec73463b` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 030 | `030_rinovyx_daily_settlement_ledger.cjs` | `20ede2166c70322b6c087a02e16d743278896a5e` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 030 | `030_rinovyx_lead_conversion_tracking.cjs` | `a71e9dd72a9e957c1a97a496e04f972953ebbf86` | PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 031 | `031_rinovyx_settlement_idempotency_guards.cjs` | `b14ef5620223e1b1db4d630d639ad75c00249717` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 032 | `032_rinovyx_commission_disputes.cjs` | `ecca5d64ecfc37a15a7078f02382506d7d78ea99` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 033 | `033_rinovyx_financial_adjustments.cjs` | `1a768cc9aef4b8d1804e9d242915c048ab237339` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 034 | `034_rinovyx_store_commission_rate_rules.cjs` | `859e6ec25f2a551c3aa70f84810b3afb33ed0046` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 035 | `035_rinovyx_suspension_cutoff_reference.cjs` | `b4ec1c7a359a7124bc7e8cbf99260f48d923b42f` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 036 | `036_rinovyx_disputed_statement_amounts.cjs` | `642c217a820ba742e1641504a0499e9f18a3c57a` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 037 | `037_rinovyx_payment_submitter_separation.cjs` | `af62fdf4a388c6edbc5226a35eefb40dabd29dbf` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 038 | `038_external_identity_session_revocation_boundary.cjs` | `a29aabf254b886f71e627e91eab62e450e388756` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 039 | `039_platform_staff_authorization.cjs` | `56726612a26d20de33313c78f956297e6249b252` | PR174 buyer head; PR175 upload base; PR175 upload head; PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 040 | `040_security_audit_merchant_suspension_reason.cjs` | `1f5f1f3ebdb3089ef3880a9b363d9792eac1c74f` | PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 041 | `041_rinovyx_order_payment_receipts.cjs` | `e453b09f14a434cdba927cb790a2f63ab58e357c` | PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 042 | `042_rinovyx_commission_suspension_outbox.cjs` | `8574ad2acf69fff105c7cffe3bcf68682943482a` | PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 042 | `042_rinovyx_free_active_product_capacity.cjs` | `86c89486ba68033b1cff37fc1e0b9e30476853ef` | PR174 buyer head; PR175 upload base; PR175 upload head |
| 043 | `043_rinovyx_commission_suspension_outbox_guards.cjs` | `4386e1193817af282a7cbcc63fc2c485eebf67a1` | PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 043 | `043_rinovyx_product_taxonomy.cjs` | `ebe8d04b8db9ad9011288c611caad0d5572187d6` | PR174 buyer head; PR175 upload base; PR175 upload head |
| 044 | `044_rinovyx_category_commission_policy.cjs` | `3a9adff6c2cff6c7d4836be601ff855497e9dcd3` | PR174 buyer head; PR175 upload base; PR175 upload head |
| 044 | `044_rinovyx_commission_suspension_outbox_claim_guards.cjs` | `de8e416a7e880edfa6b603b5c865d0c258876543` | PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 045 | `045_rinovyx_commission_suspension_outbox_lease_tokens.cjs` | `3f53ea3dfe52f91702974684e4576906657fa498` | PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 045 | `045_rinovyx_net_merchandise_commission_basis.cjs` | `cbd8e738f22efd50ee112e8d37bd8ce588b35dff` | PR174 buyer head; PR175 upload head |
| 045 | `045_rinovyx_pre_discount_commission_basis.cjs` | `324c2da653040b688aecc903bfc0f8028c7d2c78` | PR175 upload base |
| 046 | `046_rinovyx_buyer_checkout_payment_evidence.cjs` | `8682454ba364ee3a4ab3f563e0b4a15b1fd4984f` | PR174 buyer head; PR175 upload base; PR175 upload head |
| 046 | `046_rinovyx_commission_suspension_outbox_claim_recovery.cjs` | `3ba175368ce7c26713cc8ad988259512d31bb6ab` | PR177 hybrid head; PR180 subscription head; OFG/PR189 shared base |
| 047 | `047_rinovyx_buyer_capability_status.cjs` | `5bbab877e40f9e21d591d2941c24440d1ddec98b` | PR174 buyer head; PR175 upload base; PR175 upload head |
| 047 | `047_rinovyx_order_financial_snapshots.cjs` | `b7e51639ea0c813cbafe248134358e4ae448e058` | OFG/PR189 shared base |
| 047 | `047_rinovyx_subscription_billing_foundation.cjs` | `49bb25e6c20559450358ec0f15fa5873048ddf0e` | PR180 subscription head |
| 048 | `048_rinovyx_order_financial_evidence.cjs` | `bffdf9bf32f8414af4b0758817a4c683bd8748ef` | OFG/PR189 shared base |
| 048 | `048_rinovyx_product_images.cjs` | `e2cc34564968c75b2e87690261a07b8564d9fa68` | PR175 upload head |
| 049 | `049_rinovyx_buyer_receipt_upload.cjs` | `d98dd9596a9b1d48f28cc4d53355beacd8c23b62` | PR175 upload head |
| 049 | `049_rinovyx_order_financial_consumer_provenance.cjs` | `aa670f31d33e92d77a91dcd2ee05cdb7ea9a4053` | OFG/PR189 shared base |
| 050 | `050_rinovyx_buyer_receipt_finance_review.cjs` | `d51bf9fea4e3370357af7c791088d4ce8a1cbffb` | PR175 upload head |
| 051 | `051_rinovyx_revoke_app_scan_transition_exec.cjs` | `fb24df1de623573bf14b3774c997695361a8f360` | PR175 upload head |

## Same filename, different content fingerprints

- `042_rinovyx_free_active_product_capacity.cjs`: PR174 buyer head = `86c89486ba68033b1cff37fc1e0b9e30476853ef`; PR175 upload base = `32ce8de7ba509690267dad5c4691a762c5770e3d`; PR175 upload head = `86c89486ba68033b1cff37fc1e0b9e30476853ef`
- `044_rinovyx_category_commission_policy.cjs`: PR174 buyer head = `3a9adff6c2cff6c7d4836be601ff855497e9dcd3`; PR175 upload base = `6a6404b85f168c3b4780657d806f240e55e2d1cc`; PR175 upload head = `3a9adff6c2cff6c7d4836be601ff855497e9dcd3`
- `046_rinovyx_buyer_checkout_payment_evidence.cjs`: PR174 buyer head = `8682454ba364ee3a4ab3f563e0b4a15b1fd4984f`; PR175 upload base = `4054c50ecdd04ee878435d06e6e4389dbe37792f`; PR175 upload head = `8682454ba364ee3a4ab3f563e0b4a15b1fd4984f`

## Prefix collisions by purpose

### 030
- `030_rinovyx_daily_settlement_ledger.cjs` — PR174 buyer head: `20ede2166c70322b6c087a02e16d743278896a5e`; PR175 upload base: `20ede2166c70322b6c087a02e16d743278896a5e`; PR175 upload head: `20ede2166c70322b6c087a02e16d743278896a5e`; PR177 hybrid head: `20ede2166c70322b6c087a02e16d743278896a5e`; PR180 subscription head: `20ede2166c70322b6c087a02e16d743278896a5e`; OFG/PR189 shared base: `20ede2166c70322b6c087a02e16d743278896a5e`
- `030_rinovyx_lead_conversion_tracking.cjs` — PR177 hybrid head: `a71e9dd72a9e957c1a97a496e04f972953ebbf86`; PR180 subscription head: `a71e9dd72a9e957c1a97a496e04f972953ebbf86`; OFG/PR189 shared base: `a71e9dd72a9e957c1a97a496e04f972953ebbf86`

### 042
- `042_rinovyx_commission_suspension_outbox.cjs` — PR177 hybrid head: `8574ad2acf69fff105c7cffe3bcf68682943482a`; PR180 subscription head: `8574ad2acf69fff105c7cffe3bcf68682943482a`; OFG/PR189 shared base: `8574ad2acf69fff105c7cffe3bcf68682943482a`
- `042_rinovyx_free_active_product_capacity.cjs` — PR174 buyer head: `86c89486ba68033b1cff37fc1e0b9e30476853ef`; PR175 upload base: `32ce8de7ba509690267dad5c4691a762c5770e3d`; PR175 upload head: `86c89486ba68033b1cff37fc1e0b9e30476853ef`

### 043
- `043_rinovyx_commission_suspension_outbox_guards.cjs` — PR177 hybrid head: `4386e1193817af282a7cbcc63fc2c485eebf67a1`; PR180 subscription head: `4386e1193817af282a7cbcc63fc2c485eebf67a1`; OFG/PR189 shared base: `4386e1193817af282a7cbcc63fc2c485eebf67a1`
- `043_rinovyx_product_taxonomy.cjs` — PR174 buyer head: `ebe8d04b8db9ad9011288c611caad0d5572187d6`; PR175 upload base: `ebe8d04b8db9ad9011288c611caad0d5572187d6`; PR175 upload head: `ebe8d04b8db9ad9011288c611caad0d5572187d6`

### 044
- `044_rinovyx_category_commission_policy.cjs` — PR174 buyer head: `3a9adff6c2cff6c7d4836be601ff855497e9dcd3`; PR175 upload base: `6a6404b85f168c3b4780657d806f240e55e2d1cc`; PR175 upload head: `3a9adff6c2cff6c7d4836be601ff855497e9dcd3`
- `044_rinovyx_commission_suspension_outbox_claim_guards.cjs` — PR177 hybrid head: `de8e416a7e880edfa6b603b5c865d0c258876543`; PR180 subscription head: `de8e416a7e880edfa6b603b5c865d0c258876543`; OFG/PR189 shared base: `de8e416a7e880edfa6b603b5c865d0c258876543`

### 045
- `045_rinovyx_commission_suspension_outbox_lease_tokens.cjs` — PR177 hybrid head: `3f53ea3dfe52f91702974684e4576906657fa498`; PR180 subscription head: `3f53ea3dfe52f91702974684e4576906657fa498`; OFG/PR189 shared base: `3f53ea3dfe52f91702974684e4576906657fa498`
- `045_rinovyx_net_merchandise_commission_basis.cjs` — PR174 buyer head: `cbd8e738f22efd50ee112e8d37bd8ce588b35dff`; PR175 upload head: `cbd8e738f22efd50ee112e8d37bd8ce588b35dff`
- `045_rinovyx_pre_discount_commission_basis.cjs` — PR175 upload base: `324c2da653040b688aecc903bfc0f8028c7d2c78`

### 046
- `046_rinovyx_buyer_checkout_payment_evidence.cjs` — PR174 buyer head: `8682454ba364ee3a4ab3f563e0b4a15b1fd4984f`; PR175 upload base: `4054c50ecdd04ee878435d06e6e4389dbe37792f`; PR175 upload head: `8682454ba364ee3a4ab3f563e0b4a15b1fd4984f`
- `046_rinovyx_commission_suspension_outbox_claim_recovery.cjs` — PR177 hybrid head: `3ba175368ce7c26713cc8ad988259512d31bb6ab`; PR180 subscription head: `3ba175368ce7c26713cc8ad988259512d31bb6ab`; OFG/PR189 shared base: `3ba175368ce7c26713cc8ad988259512d31bb6ab`

### 047
- `047_rinovyx_buyer_capability_status.cjs` — PR174 buyer head: `5bbab877e40f9e21d591d2941c24440d1ddec98b`; PR175 upload base: `5bbab877e40f9e21d591d2941c24440d1ddec98b`; PR175 upload head: `5bbab877e40f9e21d591d2941c24440d1ddec98b`
- `047_rinovyx_order_financial_snapshots.cjs` — OFG/PR189 shared base: `b7e51639ea0c813cbafe248134358e4ae448e058`
- `047_rinovyx_subscription_billing_foundation.cjs` — PR180 subscription head: `49bb25e6c20559450358ec0f15fa5873048ddf0e`

### 048
- `048_rinovyx_order_financial_evidence.cjs` — OFG/PR189 shared base: `bffdf9bf32f8414af4b0758817a4c683bd8748ef`
- `048_rinovyx_product_images.cjs` — PR175 upload head: `e2cc34564968c75b2e87690261a07b8564d9fa68`

### 049
- `049_rinovyx_buyer_receipt_upload.cjs` — PR175 upload head: `d98dd9596a9b1d48f28cc4d53355beacd8c23b62`
- `049_rinovyx_order_financial_consumer_provenance.cjs` — OFG/PR189 shared base: `aa670f31d33e92d77a91dcd2ee05cdb7ea9a4053`

## Safety and interpretation

- This inventory proves which filenames and Git blob fingerprints exist at the listed commits; it does not prove whether any migration was applied to any database.
- Never rename or renumber an already-applied migration. Reconcile against the authoritative migration ledger first.
- The duplicate-prefix validator is a repository policy guard. The current pilot-line checker permits only the exact, pinned pair of prefix-030 files and their exact Git blob fingerprints; any other duplicate prefix or content change fails closed. Prefixes 042–049 remain conflicting across the separate buyer checkout/upload and hybrid/OFG feature lines if those branches are combined.
- Do not infer execution order from filenames alone. The final chain must be derived from reviewed branch ancestry, schema dependencies, and the applied migration ledger.
