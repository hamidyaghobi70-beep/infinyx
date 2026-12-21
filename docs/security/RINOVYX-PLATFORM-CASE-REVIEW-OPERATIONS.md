# RINOVYX Platform Case Reviewer Operations Runbook
**Status:** Operational procedure for controlled staff provisioning  
**Related design:** `RINOVYX-PLATFORM-CASE-REVIEW-DESIGN-001.md`  
**Capability:** `platform.customer.case.read`  
**Role:** `platform_case_reviewer`

## Scope

This runbook covers assignment and revocation of the read-only platform case-review role. It does not authorize case adjudication, buyer/seller case closure, delivery confirmation, refund, reversal, settlement, payout, or ledger mutation.

There is currently no self-service UI or API for platform staff role assignment. Provisioning is a controlled operator/DBA action. Do not expose this procedure as a public or tenant-facing endpoint.

## Preconditions

Before assigning the role, verify all of the following:

1. The target user already has an active platform staff account.
2. The target user account security state is active.
3. The provisioner is a distinct, approved operational actor.
4. The target does not already have an active assignment for this role.
5. The target has no finance, access-administration, or security-auditor role assignment. Case review must remain segregated from financial verification and access control.
6. The role has exactly one permission: `platform.customer.case.read`.

Check the role permission set:

```sql
SELECT permission_key
FROM public.platform_role_permissions
WHERE role_key = 'platform_case_reviewer'
ORDER BY permission_key;
```

Expected result: exactly one row, `platform.customer.case.read`.

Check the target and current assignments:

```sql
SELECT
  staff.user_id,
  staff.status AS staff_status,
  account.status AS account_status,
  assignment.role_key,
  assignment.revoked_at
FROM public.platform_staff_accounts staff
JOIN public.user_account_security account ON account.user_id = staff.user_id
LEFT JOIN public.platform_staff_role_assignments assignment
  ON assignment.user_id = staff.user_id
 AND assignment.revoked_at IS NULL
WHERE staff.user_id = :'reviewer_user_id';
```

Do not proceed unless both statuses are `active` and the role assignments satisfy the separation-of-duties rule above.

## Assign

Run from the approved privileged operational database session. Use the actual target and provisioner UUIDs as psql variables; do not accept either value from an untrusted request.

```sql
BEGIN;

INSERT INTO public.platform_staff_role_assignments
  (user_id, role_key, assigned_by_user_id)
SELECT
  :'reviewer_user_id'::uuid,
  'platform_case_reviewer',
  :'provisioner_user_id'::uuid
WHERE :'reviewer_user_id'::uuid <> :'provisioner_user_id'::uuid
  AND EXISTS (
    SELECT 1
    FROM public.platform_staff_accounts staff
    JOIN public.user_account_security account
      ON account.user_id = staff.user_id
    WHERE staff.user_id = :'reviewer_user_id'::uuid
      AND staff.status = 'active'
      AND account.status = 'active'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.platform_staff_role_assignments current_assignment
    JOIN public.platform_role_permissions existing_permission
      ON existing_permission.role_key = current_assignment.role_key
    WHERE current_assignment.user_id = :'reviewer_user_id'::uuid
      AND current_assignment.revoked_at IS NULL
      AND existing_permission.permission_key IN (
        'platform.finance.settlement.read',
        'platform.finance.payment.read',
        'platform.finance.payment.verify',
        'platform.finance.payment.reject',
        'platform.access.manage',
        'platform.security.audit.read'
      )
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.platform_staff_role_assignments current_assignment
    WHERE current_assignment.user_id = :'reviewer_user_id'::uuid
      AND current_assignment.role_key = 'platform_case_reviewer'
      AND current_assignment.revoked_at IS NULL
  )
RETURNING assignment_id, user_id, role_key, assigned_by_user_id, assigned_at;

COMMIT;
```

If the statement returns no row, treat the assignment as unsuccessful and investigate; do not bypass the preconditions. The existing database triggers write an append-only platform audit event and revoke the target's active sessions so that a fresh authenticated session is required.

## Verify

```sql
SELECT
  assignment.assignment_id,
  assignment.user_id,
  assignment.role_key,
  assignment.assigned_by_user_id,
  assignment.assigned_at,
  assignment.revoked_at,
  permission.permission_key
FROM public.platform_staff_role_assignments assignment
JOIN public.platform_role_permissions permission
  ON permission.role_key = assignment.role_key
WHERE assignment.user_id = :'reviewer_user_id'::uuid
  AND assignment.role_key = 'platform_case_reviewer'
  AND assignment.revoked_at IS NULL;
```

Then verify the append-only audit history for the corresponding `platform.staff_role_assigned` event before informing the staff member. The authenticated API is:

- `GET /api/platform/customer-cases?limit=50`
- `GET /api/platform/customer-cases/:caseId`

The API only returns structured case metadata and bounded event history. It does not provide any decision or financial action.

## Revoke

Revoke the assignment; never delete it or rewrite its history.

```sql
BEGIN;

UPDATE public.platform_staff_role_assignments
SET revoked_at = clock_timestamp(),
    revoked_by_user_id = :'provisioner_user_id'::uuid
WHERE assignment_id = :'assignment_id'::uuid
  AND user_id = :'reviewer_user_id'::uuid
  AND role_key = 'platform_case_reviewer'
  AND revoked_at IS NULL
  AND :'provisioner_user_id'::uuid <> :'reviewer_user_id'::uuid
RETURNING assignment_id, user_id, role_key, revoked_by_user_id, revoked_at;

COMMIT;
```

The existing one-way revocation guard, append-only audit trigger, and session-revocation trigger must remain enabled. Verify that no active assignment remains and that the `platform.staff_role_revoked` audit event exists.

## Release and safety boundary

- Do not grant the case reviewer any finance or access-administration permission.
- Do not use the finance executor role for case reads.
- Do not edit the database grants or bypass the dedicated reader functions.
- Do not resolve an objection, mark delivery confirmed, release platform share, refund, reverse, or settle funds through this capability.
- Legal/statutory objection resolution and post-confirmation reversal semantics remain separate product/legal work.
- No real staff assignment is made by this runbook or by the current PR. This document describes the controlled operational procedure only.
