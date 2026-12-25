One-time, explicitly reviewed trigger for the guarded RINOVYX Neon staging migration workflow.
Target: project still-star-62000138 / branch rinovyx-v1-staging-20261225 (br-winter-queen-bglz74wu) / database rinovyx_test.
Authorized by the project owner on 2026-12-25 to apply and verify the current candidate migration chain on this dedicated staging branch only.
No production database, application deployment, or live payment action is authorized by this marker.

Execution request: run the guarded Neon staging migration workflow against the current candidate branch head after the PostgreSQL 17 rehearsal and scoped executor-role correction.
Requested on: 2026-12-25.

Re-trigger after repository Actions variable was enabled by the project owner.

Trigger commit explicitly carries the required workflow marker.

Execution authorized in this conversation on 2026-12-25 by the project owner: apply and verify candidate migrations 188-192 on the dedicated Neon staging branch only.

Additional owner approval received in chat on 2026-12-25: apply migration 193 and re-run the guarded ordered migration chain on this same dedicated Neon staging branch. This does not authorize production changes or deployment.

Additional owner instruction in this conversation on 2026-12-25: continue RINOVYX image-storage work and apply the reviewed, additive image quota migrations 194-197 to this dedicated Neon staging branch only, after CI and migration rehearsal validation. This authorizes no production database change, merge, deployment, or live payment action.
