# RAC Lease Renewal — Stage 5

**Status:** Bounded lease renewal transition implemented; no worker loop is activated.  
**Schema migration:** 098

A worker may extend an active lease only when it presents both the current worker ID and current lease fencing token. The new expiry must be later than the current expiry and no more than 900 seconds beyond the caller's timestamp. The database independently enforces a 15-minute maximum horizon against database time, requires an unexpired prior lease, and keeps worker ID/token immutable.

Renewal increments the task version but does not increment the execution attempt. A database audit event of type `lease_renewed` is written in the same transaction. Same-state updates without a real lease extension are rejected.

This is only the lease contract. It does not create a worker, schedule renewals, or extend authority across tenants. The worker must still operate within a verified tenant transaction and may not continue after its lease expires.
