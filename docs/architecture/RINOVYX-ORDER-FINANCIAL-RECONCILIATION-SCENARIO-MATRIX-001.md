# RINOVYX Order Financial Reconciliation Scenario Matrix
**ID:** RINOVYX-ORDER-FIN-RECON-SCENARIOS-001  
**Revision:** R0.1.0  
**Status:** DRAFT — SYNTHETIC TEST DESIGN ONLY — NOT EXECUTED / NOT APPROVED FOR IMPLEMENTATION  
**Parent:** RINOVYX-ORDER-FIN-RECON-BACKFILL-001  
**Report contract:** RINOVYX-ORDER-FIN-RECON-REPORT-SCHEMA-001  
**Existing PostgreSQL test spec:** RINOVYX-ORDER-FIN-PG-TEST-SPEC-001  
**Normative policy:** DEC-FIN-01..10 and DEC-SEC-01

> All examples in this document are synthetic and illustrative. This is a test-design artifact only. No production data, database, SQL, application code, migration, test runner, backfill, financial posting, role/RLS/grant change, provider, worker, receipt/commission cutover, publication, merge, release or deployment is authorized or executed.

## 1. Purpose

This matrix converts the reconciliation protocol into deterministic scenario-level expectations. It defines synthetic source facts, evidence conditions, expected classification, receipt comparison, commission eligibility, exception codes and required test assertions. It is intended to prevent implementation teams from treating a numerically plausible legacy total as proof of the underlying financial components.

The matrix is not an assertion that any scenario currently exists in production. It does not prove that the current code passes or fails any test.

## 2. Fixture conventions

- All monetary examples use integer IRR minor units for arithmetic illustration. They are not prices, rates or business settings.
- `T` is a synthetic tenant; `O` is a synthetic order; `A` is an accepted agreement version only where explicitly stated.
- A complete example uses merchandise gross 100,000 IRR, discount 10,000 IRR, net merchandise 90,000 IRR, tax 0 IRR with explicit authoritative zero evidence, shipping 5,000 IRR and other payable charges 0 IRR with explicit evidence. Customer payable is therefore 95,000 IRR.
- Where an explicit zero is stated, its source evidence must exist. Missing evidence is always UNKNOWN, never zero.
- “Receipt matched” means exact amount, currency, exponent, order and tenant match to the reconstructed customer payable. A seller attestation is not provider verification.
- Commission eligibility requires all applicable policy conditions: fulfilled order, valid campaign attribution, accepted effective agreement, valid full-payment receipt, net merchandise basis, and no unresolved hold/dispute.
- “No posting” means the reconciliation projection does not mutate existing assessment, receipt, refund or ledger records.
- The scenario result is evaluated at a fixed source watermark, exact code SHA and ruleset version.

## 3. Scenario matrix

| ID | Synthetic source condition | Expected classification / state | Receipt and commission expectation | Required assertion |
|---|---|---|---|---|
| RFX-001 | All order lines, discount allocation, explicit zero tax, shipping, explicit zero other charge and immutable provenance exist; exact arithmetic | RECONSTRUCTABLE_COMPLETE | Exact receipt can match 95,000; commission basis 90,000 only if eligibility facts also pass | Full provenance, exact arithmetic and zero variance |
| RFX-002 | Same as RFX-001, but no campaign attribution | RECONSTRUCTABLE_COMPLETE; commission INELIGIBLE | Receipt may match; no commission assessment | Snapshot completeness is independent of campaign eligibility |
| RFX-003 | Complete financial components and campaign attribution, but no accepted effective agreement | RECONSTRUCTABLE_COMPLETE; commission INELIGIBLE | Receipt may match; no default rate or assessment | Missing agreement fails closed; no implied rate |
| RFX-004 | Complete order, fulfilled, attribution and accepted agreement; exact full receipt | RECONSTRUCTABLE_COMPLETE; commission ELIGIBLE subject to approved rate | Basis is net merchandise 90,000, not payable 95,000 | Tax/shipping excluded from commission basis |
| RFX-005 | Discount is explicitly zero and evidenced | RECONSTRUCTABLE_COMPLETE | Commission basis uses gross less explicit zero discount | Explicit zero is distinct from absent discount |
| RFX-006 | Discount amount exists but allocation to lines is absent and no immutable allocation evidence exists | LEGACY_UNRECONSTRUCTABLE or REVIEW only if admissible evidence can resolve | No new commission calculation | Do not infer allocation or distribute proportionally without source rule |
| RFX-007 | Tax component missing; legacy total exists | LEGACY_UNRECONSTRUCTABLE | Receipt not comparable to proven payable; commission basis may remain unproven | Missing tax is UNKNOWN, not zero |
| RFX-008 | Shipping component missing; legacy total exists | LEGACY_UNRECONSTRUCTABLE | Receipt not comparable; do not assume free shipping | Missing shipping is UNKNOWN, not zero |
| RFX-009 | Only legacy `total_minor_units=95,000` exists; no reliable lines or components | LEGACY_UNRECONSTRUCTABLE | Preserve receipt/legacy values; no commission basis | Never relabel legacy total as net merchandise |
| RFX-010 | Header says 95,000 but authoritative components sum to 96,000 | CONFLICTED | No receipt match assertion; no commission | Arithmetic mismatch quarantines row |
| RFX-011 | Two authoritative source versions disagree on confirmed line price | CONFLICTED | No commission; human investigation | Do not choose latest by timestamp unless authority semantics explicitly prove it |
| RFX-012 | Receipt is exactly 95,000 IRR and payable is authoritatively 95,000 IRR | RECONSTRUCTABLE_COMPLETE; receipt MATCHED | Payment condition may pass; commission still depends on other eligibility | Exact currency/exponent/order/tenant match |
| RFX-013 | Receipt is 94,999 IRR against payable 95,000 IRR | Snapshot may be RECONSTRUCTABLE_COMPLETE; receipt MISMATCH | Not fully paid; commission ineligible pending valid completion | No tolerance or rounding acceptance |
| RFX-014 | Receipt record exists but payable cannot be reconstructed | LEGACY_UNRECONSTRUCTABLE; receipt UNCOMPARABLE | Preserve seller attestation; no commission | Receipt cannot fill missing component evidence |
| RFX-015 | Two receipt records claim same payment effect with same idempotency identity | CONFLICTED or duplicate classification per proven lifecycle | No double payment/commission effect | Duplicate receipt never doubles financial effect |
| RFX-016 | Same amount appears in two receipts but independent legitimate partial payments are evidenced | REVIEW until payment aggregation contract proves completeness | Do not infer full payment from sum alone | Partial receipt semantics require source contract and exact allocation |
| RFX-017 | Order has no campaign attribution event | Financial classification independent; commission INELIGIBLE | No commission | Do not infer attribution from later click or social interaction |
| RFX-018 | Attribution points to another tenant's campaign/order | CONFLICTED; security anomaly | No commission; security escalation | Cross-tenant reference is a hard blocker |
| RFX-019 | Agreement was accepted after order effective time | Financial snapshot may be complete; commission INELIGIBLE | No retroactive agreement | Effective interval and acceptance time are enforced |
| RFX-020 | Current agreement rate differs from historically effective accepted version | Classification unchanged; agreement version must be historical effective version | No retroactive repricing | Never apply current rate to old order |
| RFX-021 | Full refund has authoritative component allocations for the order | Snapshot complete; refund state FULLY_REVERSED | Net eligible merchandise commission basis becomes zero via linked reversal/adjustment; original posting retained | Reversal is append-only and linked to original |
| RFX-022 | Partial merchandise refund with authoritative line/component allocation | Snapshot complete; refund PARTIAL | Commission basis reduced only by eligible merchandise refund amount | Exact proportional/component allocation and rounding rule required |
| RFX-023 | Refund amount exists but merchandise/tax/shipping allocation is absent | REVIEW or CONFLICTED depending on evidence | No automatic commission adjustment | Do not assume refund applies to merchandise first |
| RFX-024 | Refund exceeds remaining refundable component balance | CONFLICTED | Hold adjustment; no negative silent basis | Over-refund is exception, not clamped value |
| RFX-025 | Chargeback dispute is open | Snapshot may be complete; dispute OPEN | Disputed amount held; no final win/loss classification | Open dispute is not final chargeback outcome |
| RFX-026 | Chargeback outcome is final and authoritative | Snapshot complete; dispute FINAL | Apply linked adjustment according to approved outcome; never rewrite original | Final outcome evidence and adjustment linkage required |
| RFX-027 | Order is cancelled before confirmation and has no financial effect | NON_FINANCIAL_OR_DRAFT | No receipt/commission expectation | Lifecycle exclusion reason recorded |
| RFX-028 | Confirmed order later cancelled before fulfillment, with receipt/refund evidence | Financial record remains in scope; classification based on evidence | Commission not eligible as fulfilled condition fails; refund handled separately | Cancellation does not erase financial history |
| RFX-029 | Duplicate order rows share apparent customer and amount but no authoritative duplicate linkage | REVIEW or CONFLICTED | No automatic merge or deletion | Similarity is not proof of duplicate identity |
| RFX-030 | Duplicate identity is proven by stable source event/idempotency linkage | DUPLICATE_OR_SUPERSEDED | Preserve both originals; canonical relationship explicit | No destructive deduplication |
| RFX-031 | Currency code/exponent mismatch across line and charge components | CONFLICTED | No conversion or commission | No implicit FX or denomination assumption |
| RFX-032 | Toman display amount converts exactly to IRR using pinned 10:1 rule and source denomination is evidenced | RECONSTRUCTABLE_COMPLETE if all other facts complete | Arithmetic in canonical IRR; preserve original display denomination | Exact integer conversion, no float |
| RFX-033 | Toman/IRR denomination is inferred only from magnitude or symbol | CONFLICTED / REVIEW | No commission basis | Never guess currency denomination |
| RFX-034 | Toman conversion creates fractional minor unit or relies on rounding | CONFLICTED | No commission basis | No rounding repair for canonical financial value |
| RFX-035 | Same frozen watermark and ruleset are processed twice | Same classifications and canonical hashes | No financial effects in either run | Deterministic repeatability |
| RFX-036 | Source order changes after dry-run watermark but before proposed write | Existing report remains valid for old watermark; candidate row is stale | Proposed write aborts/requires new run | Source fingerprint recheck prevents stale backfill |
| RFX-037 | Batch crashes after committed additive snapshots and before checkpoint update | Run interruption; resume only under same frozen snapshot | No duplicate snapshot or posting | Idempotent per-order write key and checkpoint recovery |
| RFX-038 | A source row cannot be read due to permission/timeout | Explicit failed-to-read result/control count; run cannot silently close as complete | No commission decision from missing scan | 100% source accounting; fail closed |
| RFX-039 | Report row references evidence from a different tenant | CONFLICTED plus security incident | No commission or backfill | Tenant boundary violation blocks package |
| RFX-040 | Existing posted commission differs from recomputed eligible basis | Financial row classification independent; discrepancy exception OPEN | Preserve existing posting; no overwrite or automatic adjustment | Comparison is projection-only; correction requires separate approved adjustment |
| RFX-041 | Existing receipt timestamp was supplied by client rather than DB-owned received_at | REVIEW/CONFLICTED for deadline provenance | Do not calculate due date from untrusted timestamp | DEC-FIN-09 uses valid DB-owned receipt timestamp |
| RFX-042 | A seller claims provider verification but no approved provider evidence/integration exists | Receipt remains seller attestation | No provider-verified label | Never upgrade evidence grade based on assertion |
| RFX-043 | Explicit zero shipping/tax is supported by immutable checkout facts | RECONSTRUCTABLE_COMPLETE | Payable includes zero components; commission uses net merchandise | KNOWN_ZERO evidence is present |
| RFX-044 | Tax/shipping record is absent and an operator proposes to fill zero to make totals balance | LEGACY_UNRECONSTRUCTABLE or CONFLICTED | No commission | Reject manual zero-fill without source evidence |
| RFX-045 | Existing ledger contains duplicate postings for one source event | CONFLICTED / ledger exception | Do not post or reverse automatically | Idempotency and ledger uniqueness failure is visible |
| RFX-046 | Tenant membership is inactive or caller lacks finance-review permission | Access denied; no row-level financial result exposed | No operation | Authorization checked before tenant-scoped report access |

## 4. Scenario execution model (future authorization required)

When and only when a separate implementation/test authorization is granted, the test harness should:
1. Build fixtures from synthetic data only, using deterministic fixture IDs and frozen timestamps.
2. Insert fixtures through supported domain setup paths or isolated test database setup, never by editing production records.
3. Run the classifier against a pinned ruleset and exact candidate SHA.
4. Compare classification, anomaly codes, monetary components, receipt status, commission eligibility and result hashes against expected outputs.
5. Assert no financial side effects: no new receipt, assessment, adjustment, ledger posting, provider call, outbox activation or worker execution.
6. Run tenant-isolation scenarios under actual least-privilege database roles and transaction-scoped tenant context.
7. Capture machine-readable result artifacts and link each assertion to its scenario ID.
8. Keep failed scenarios visible; no test may be skipped silently because source evidence is inconvenient.

## 5. Cross-cutting invariants

The following assertions apply to every scenario where relevant:
- Unknown, absent, explicit zero and not-applicable remain distinct.
- No amount is represented as floating point.
- Currency and exponent are explicit on every monetary value.
- Source authority and provenance are retained for every reconstructed component.
- Commission eligibility is independent from snapshot completeness.
- Receipt existence is independent from proof of customer payable composition.
- No retroactive agreement, price, tax or attribution is inferred.
- Refunds, disputes and adjustments link to originals and never erase them.
- Existing posted financial records are read-only during reconciliation.
- No cross-tenant evidence reference is accepted.
- No run may report success while rows are missing, unreadable or silently excluded.
- Dry-run/report generation has zero financial side effects.

## 6. Coverage mapping

| Scenario range | Existing test groups | Required assertions |
|---|---|---|
| RFX-001..008, RFX-043..044 | PG-HIST, PG-ARITH | Complete vs missing components; unknown vs zero; discount allocation |
| RFX-009..011 | PG-HIST, PG-ARITH | Legacy aggregate non-reconstruction; arithmetic and source conflicts |
| RFX-012..016 | PG-RCP, PG-REC | Exact receipt, underpayment, non-comparable receipt and duplicate/partial receipt |
| RFX-017..020 | PG-COM, PG-HIST | Attribution and agreement effective-version eligibility |
| RFX-021..026, RFX-028 | PG-COM, PG-REC | Refund/chargeback lifecycle, component allocation and append-only adjustment |
| RFX-027, RFX-029..030 | PG-HIST, PG-REC | Draft/cancelled exclusion and evidence-backed duplicate handling |
| RFX-031..034 | PG-ARITH | Currency/exponent and exact IRR/toman conversion |
| RFX-035..038 | PG-REC, PG-MIG | Repeatability, stale source, crash recovery and failed-read accounting |
| RFX-039, RFX-046 | PG-SEC | Cross-tenant evidence and permission enforcement |
| RFX-040..042, RFX-045 | PG-COM, PG-RCP, PG-REC | Existing posting discrepancy, receipt evidence grade and duplicate ledger effect |

All referenced PG-* groups are planned test coverage from the existing test specification. None is executed or passed by this matrix.

## 7. Acceptance thresholds

For an eventual authorized exact-head test run:
- 100% of 46 scenarios have an explicit expected outcome and executable assertion mapping.
- 0 missing-vs-zero conflation.
- 0 legacy aggregate values promoted to net merchandise without evidence.
- 0 retroactive pricing/tax/agreement inference.
- 0 duplicate financial effects.
- 0 unexplained arithmetic variance among COMPLETE rows.
- 0 cross-tenant reads or references.
- 0 financial side effects from classification/reconciliation.
- 100% of failed reads and exclusions accounted for.
- 100% of existing ledger/receipt/assessment records unchanged by dry-run.

These are acceptance targets, not measured results.

## 8. Open implementation dependencies

- Exact current order/line/discount/tax/shipping schema and event provenance must be re-read at the candidate SHA.
- The actual financial snapshot model and immutable-source rules must be implemented only after approval.
- The existing test specification may need extension to cover report hashes, evidence grades, missing-vs-zero and source-watermark staleness.
- Actual PostgreSQL, real role grants/RLS, transaction-scoped tenant context and backup/restore tests remain required.
- Written Iran-specific legal/accounting review remains a release gate.
- No numeric commission rate, AI quota or provider price is defined here.

## 9. Approval and authorization

**Scenario matrix status:** DRAFT — SYNTHETIC TEST DESIGN ONLY.  
**Founder approval:** PENDING.  
**Test implementation/execution:** NOT AUTHORIZED.  
**Production data access:** NOT AUTHORIZED.  
**Migration/backfill/write:** NOT AUTHORIZED.  
**Financial posting / receipt or commission cutover:** NOT AUTHORIZED.  
**Financial activation / customer billing:** NOT READY / NOT AUTHORIZED.

Prior policy approvals do not authorize this test artifact or execution. PR #177 must remain Open, Draft and Not Merged.
