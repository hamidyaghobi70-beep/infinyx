# RAC Expired Lease Recovery — Stage 4

**Status:** Tenant-scoped recovery primitive implemented; not scheduled or runtime-enabled.  
**Schema migration:** 097

## Recovery policy

The database function `recover_expired_rac_tasks_for_current_tenant` operates only within an existing `app.tenant_id` transaction context and bounds each batch to 1–100 rows. It locks candidates with `FOR UPDATE SKIP LOCKED`.

- Expired `leased` tasks have not started execution (attempt count is incremented only at `running`). They may safely return to `queued`, with bounded exponential delay.
- Expired `running` tasks move to `reconciliation_required`. They are never automatically retried because a side effect may have completed before the worker disappeared.
- Expired `cancel_requested` tasks also move to `reconciliation_required`; the system does not assume cancellation stopped an in-flight side effect.

The database task-update trigger and append-only task-event trigger run in the same transaction. Each recovered state change increments the task version and produces a task event. Recovery events are attributed to the system actor.

## Safety and limitations

This function is a recovery primitive, not a scheduler. It does not poll automatically, cross tenant boundaries, or establish a privileged worker identity. It must be invoked inside the existing verified tenant transaction. A future autonomous scheduler requires a narrowly scoped internal worker identity and tenant-safe dispatch protocol.

No running task is replayed automatically. Reconciliation remains a separate explicit engineering stage. No production migration or runtime activation is included.
