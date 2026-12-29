# RINOVYX V1 — Refund and commission accounting reconciliation audit

**Reviewed:** 2026-12-29  
**Repository:** `hamidyaghobi70-beep/infinyx`  
**Branch:** `work/rinovyx-repair-gates-20261229`  
**Reviewed head:** `2b115adcca94b817501c8dfa81ea19209eef372e`  
**Status:** BLOCKED — source-level reconciliation found; no live database or money operation performed.

## Executive finding

The TypeScript domain reducer models the current founder decision as immediate recognition of the buyer-paid 7% platform commission when manual receipt is verified. The PostgreSQL financial journal does not implement that same lifecycle. The legacy database path still treats the verified 7% as a buyer-deposit liability and recognizes revenue only through the former delivery/two-hour settlement path. Migration 204 revokes application execution of the legacy delivery entry points but does not replace the accounting trigger or settlement function with an immediate-on-receipt journal posting.

This means the reducer's tests are not sufficient evidence that the actual PostgreSQL journal follows the current V1 policy. The refund path also remains a legacy full-deposit reversal design and is not yet demonstrated as a clean platform-commission-only reversal.

## Evidence inspected

1. `src/core/rinovyx-deposit-ledger.ts`
   - `deposit_verified` sets `recognizedPlatformShareMinorUnits` to the verified amount in the in-memory reducer.
   - The reducer permits only a full verified-commission refund after recognition and subtracts it from the recognized platform share.
   - The reducer is explicitly a domain guard, not a persistence or accounting substitute.

2. `test/core/rinovyx-deposit-ledger.test.ts`
   - Tests assert immediate recognition and a full refund of the 7% amount.
   - These are reducer-only tests; they do not prove the PostgreSQL journal postings or refund transfer authorization.

3. `migrations/121_rinovyx_automated_double_entry_accounting.cjs`
   - On `deposit_verified`, the accounting trigger posts Dr bank/payment clearing and Cr buyer deposit liability.
   - On `refund_initiated`, it requires the refund amount to equal the immutable snapshot's full deposit amount.
   - If the legacy commission settlement exists, the reversal uses account code `4190` named `Seller commission reversals`; otherwise it transfers the liability to buyer refund payable.
   - `rinovyx_try_settle_commission` requires a dispatched storefront order, seller acceptance, a delivered event, and a legacy delivery-confirmation workflow in `buyer_confirmed` or `auto_confirmed` state.

4. `migrations/124_rinovyx_two_hour_no_objection_commission_settlement.cjs` and `migrations/127_rinovyx_settlement_tenant_context.cjs`
   - Preserve the delivery-workflow/two-hour dependency in the database settlement function.
   - The platform-share validator still checks buyer receipt confirmation or an elapsed legacy two-hour deadline.

5. `migrations/204_rinovyx_retire_two_hour_delivery_confirmation.cjs`
   - Revokes application execution of the seller delivery notice, buyer two-hour response, and auto-confirm worker functions.
   - It does not replace `rinovyx_post_deposit_ledger_accounting`, rewrite `rinovyx_try_settle_commission`, or install an immediate revenue-posting trigger for `deposit_verified`.

6. `migrations/205_rinovyx_latest_founder_commission_policy_v6.cjs`
   - Publishes the latest 7% policy terms and category rates.
   - It does not reconcile the legacy financial journal implementation.

## Required forward-only correction before any financial activation

A reviewed follow-up migration and matching API/domain/test changes are required to make the persisted accounting agree with the founder's current decision:

1. At authorized manual verification of the 7% receipt, post the platform commission as RINOVYX revenue immediately. Do not leave it as a buyer-deposit liability awaiting delivery or buyer confirmation.
2. Keep the seller-direct 93% entirely outside RINOVYX ledger accounts, refund liabilities, settlement batches, and outbox transfers.
3. For an approved valid return, reverse only the RINOVYX 7% commission using a clearly named platform commission contra-revenue account and a linked, balanced journal reversal. The seller must never become the debtor for this refund.
4. Keep refund completion as a separately authorized, auditable transfer from the platform's refund payable; enforce one refund per order (or a deliberately specified partial-refund allocation model), unique references, idempotency, exact amount matching, and transaction rollback on any journal failure.
5. Define and enforce the return/refund approval evidence and authorized operator boundary. A buyer declaration alone must not trigger a transfer.
6. Retire the obsolete delivery-dependent settlement trigger/function safely without rewriting historical migrations or deleting historical evidence.
7. Add PostgreSQL integration tests that assert exact debit/credit account codes and amounts for receipt, valid refund, failed/duplicate refund, and seller-93%-exclusion; include tenant/RLS and concurrent replay cases. Update the old two-hour accounting tests so they no longer encode superseded V1 behavior.

## Release gate

Until the forward-only correction is reviewed and exact-head PostgreSQL migration rehearsal, RLS integration, API, and browser tests pass, keep real-money collection, real refunds, public checkout, production migrations, merge, and deployment disabled. This audit is source review only; it is not accounting/legal approval and does not authorize any transfer.
