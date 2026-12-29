# Calculation Vocabulary and Domain Definitions

> Status: Phase 1 normative vocabulary. Domain engines implementing these rules are built in Phases 3–12. Canonical TypeScript enums and constants matching this document live in `src/modules/shared/vocabulary.ts`.

All monetary values are stored as **integer minor units** (`BIGINT` / `BigInt`) paired with an explicit ISO 4217 currency code (e.g., `INR`, `USD`) and rounding rule. All event timestamps are stored in **UTC** (`TIMESTAMPTZ`). Shift schedules and work-date ownership are evaluated in the assigned workplace's **IANA timezone** (e.g., `Asia/Kolkata`).

---

## 1. Attendance and Time Definitions

| Term | Canonical Definition | Edge-Case / Classification Rule |
|---|---|---|
| **Punch Event** | Immutable, append-only record of a clock-in, clock-out, break-start, or break-end attempt. Carries `eventId` (idempotency key), `deviceTime`, `serverReceivedAt` (UTC), method, site reference, and optional location signal. | Retries with the same `eventId` are idempotent. Never mutated in place; corrections append approved adjustments. |
| **Work-Date Owner** | The calendar date (`YYYY-MM-DD`) in the assigned workplace's IANA timezone to which a shift, attendance session, breaks, and derived exceptions belong. | For **overnight shifts** (e.g., 22:00 → 06:00), the work-date owner is the **start date** in the assigned site's timezone, and the timezone identifier used to derive it is persisted. |
| **Scheduled Time Window** | Start and end instants derived from the published shift revision referenced at the time of scheduling, expressed in the site's IANA timezone and converted to UTC instants for comparison. | Mid-period policy or roster edits do not retroactively alter past shifts unless explicitly reprocessed with audit trail. |
| **Presence Time** | Total elapsed minutes between effective clock-in and effective clock-out for a session (or sum of split segments assigned to the same work-date owner). | Measured in integer minutes (or seconds rounded per policy when finalizing). Includes unpaid breaks until break deduction is applied. |
| **Break Time** | Either **actual break punches** (sum of paired `break_start` → `break_end` durations) or a **fixed deduction** (e.g., 60 min lunch rule). | **No double deduction:** each resolved attendance policy explicitly chooses one mode (`FIXED_DEDUCTION` vs `ACTUAL_PUNCHES` vs `GREATER_OF_FIXED_OR_ACTUAL`) per shift/policy scope. Unclosed breaks trigger a `NEEDS_REVIEW` exception. |
| **Net Working Time** | `Presence Time - Applicable Break Deduction`, floored at `0`. | Used for minimum-hours evaluation, overtime candidacy, and hourly pay calculation. |
| **Late Arrival** | Occurs when `effectiveClockIn > scheduledStart + gracePeriodMinutes`. | Arriving at `scheduledStart + gracePeriodMinutes` is **on time**. Arriving even 1 second/minute past the grace threshold (per configured granularity) is classified as `LATE` with `lateMinutes = max(0, effectiveClockIn - scheduledStart)` (or `effectiveClockIn - (scheduledStart + gracePeriodMinutes)`—explicitly stored as a policy field, never implied). |
| **Early Departure** | Occurs when `effectiveClockOut < scheduledEnd - earlyGraceMinutes`. | Evaluated only against a matched shift; produces an exception for review unless covered by approved half-day leave or approved early exit. |
| **Minimum Hours Exception** | Flagged when `Net Working Time < policy.minimumFullDayMinutes` (or half-day threshold when partial leave applies). | Surfaces in the manager exception queue (Phase 6); any deduction requires an explicit policy rule, preview, and payroll review. |
| **Overtime Candidate** | Minutes where `Net Working Time > policy.overtimeThresholdMinutes` (or approved shift extension). | **Candidates are not automatically payable.** Only **Approved Overtime** (explicitly approved by an authorized manager) feeds payroll (Phases 6, 9). |

### Geofence Signal Policy (Default Starting Rules — Phase 5)

Geolocation is treated as a **signal**, not cryptographic identity proof. Distance is computed server-side using the site's stored coordinates and radius (default `50 m`).

| Signal Condition | Classification |
|---|---|
| `distance + reportedAccuracy <= radiusMeters` | `ACCEPTED_INSIDE` |
| `distance - reportedAccuracy > radiusMeters` | `OUTSIDE_GEOFENCE` |
| Accuracy circle overlaps boundary, permission denied, poor accuracy above threshold, or unavailable | `NEEDS_REVIEW` |
| Clock-in at an approved alternate site or approved remote work permission | `ACCEPTED_ALTERNATE` |

---

## 2. Payable Days Definitions

**Payable Days** is the unit connecting attendance, rosters, holidays, and leave to period-based (monthly) salary calculation.

- **Formula (conceptual):**
  `Payable Days = Worked Full Days + (0.5 × Worked Half Days) + Paid Leave Days + Paid Holiday Days + Paid Weekly Off Days`
- **Precision:** Stored in fixed precision (e.g., basis points or decimal `0.5` / `0.25` increments—never unrounded floating-point drift).
- **Unpaid Leave (LOP) / Unexcused Absence:** Excluded from Payable Days (or explicitly deducted per organization salary basis: calendar days vs fixed 30 days vs scheduled working days).
- **Holiday / Weekly Off Overlap:** Resolved by explicit policy rule (e.g., no double-counting a paid holiday that falls on a weekly off; approved leave on a holiday reverses or excludes the holiday day per rule).
- **Proration:** Mid-month hires and exits prorate only eligible active calendar/scheduled days between `joinDate` and `exitDate` inclusive.

---

## 3. Wages vs Adjustments vs Payments (Financial Separation)

To prevent ambiguous balances and double counting, the payroll and dues ledger (Phases 9–10) strictly separates three distinct entry classes:

| Class | Meaning | Examples | Effect on Employee Balance |
|---|---|---|---|
| **Wages (Earned)** | Gross compensation earned for work or paid entitlements in a pay period, computed from effective-dated rates and approved inputs. | Base monthly prorated salary, hourly net working time pay, approved overtime pay, fixed allowances. | Increases amount owed **to** employee (`+payable`). |
| **Adjustments** | Non-wage additions, corrections, incentives, reimbursements, or deductions with explicit source IDs and audit trails. | Visit incentives, approved expense reimbursements, one-time bonuses, retroactive corrections, policy-backed deductions, salary advance recovery. | `+` increases owed to employee; `-` decreases owed to employee. |
| **Payments (Settlements)** | Actual transfer of money between the organization and the employee. **Payments are not wages.** | Monthly bank transfer, cash salary payout, partial settlement, salary advance disbursement, reimbursement payout. | Reduces outstanding balance owed to employee (or creates receivable for advances). |

### Rounding and Minor-Unit Rules
- Currency stored as ISO 4217 3-letter uppercase code (e.g., `INR`). Minor unit factor for `INR` and `USD` is `100` (paise / cents).
- **All stored amounts use integer minor units (`BIGINT`)**, e.g. ₹12,500.50 = `1250050`.
- Every rate and calculation rule records an explicit rounding rule:
  - `HALF_UP` (default commercial rounding: `2.5 → 3`)
  - `HALF_EVEN` (banker's rounding: `2.5 → 2`, `3.5 → 4`)
  - `DOWN` (truncate toward zero)
  - `UP` (round away from zero)
- Re-running a payroll preview on identical inputs, policy versions, and rounding rules **must produce identical line items and totals**.

---

## 4. Field Sales: Completed Visit Definition

A **Completed Visit** (Phases 11–12) represents verified execution of a field assignment at a customer or job site.

A visit is classified as **`COMPLETED`** only when all required criteria for the organization's configured policy are satisfied:
1. Linked to an active assignment (planned or authorized ad-hoc) within the rep's territory/team scope.
2. Has both a **check-in** event and a **check-out** event (UTC timestamps preserved; offline device time retained alongside server receipt time).
3. Carries **provenance**: reported location + accuracy (geofence check) or configured site QR scan, plus optional photo/customer sign-off if required by policy.
4. Has a recorded **visit outcome** (from configured typed options, e.g., `ORDER_TAKEN`, `NO_ORDER`, `FOLLOW_UP_REQUIRED`, `COLLECTION_DONE`, `SITE_UNAVAILABLE`).
5. Passes review if captured offline or flagged with uncertain GPS accuracy (until approved, state is `PENDING_REVIEW`, not `COMPLETED`).

**Distinction from Attendance:** Customer/job-site locations are distinct from attendance workplaces (`CUSTOMER_SITE` vs `OFFICE`/`RETAIL_BRANCH`/`WAREHOUSE`). A completed visit does **not** automatically count as an attendance clock-in/out unless the organization explicitly enables that capability rule.

---

## 5. Offline Sync & Review Status Vocabulary

Used starting in Phases 5, 8, and 11 for idempotent punch and visit synchronization:

| Status | Meaning |
|---|---|
| `PENDING` | Persisted locally (IndexedDB outbox) or received awaiting asynchronous/offline validation. |
| `CONFIRMED` | Accepted server-side and committed to the raw event log (idempotent replay returns `CONFIRMED`). |
| `NEEDS_REVIEW` | Accepted as a recorded signal but requires supervisor decision (e.g., overlapping GPS, offline unverified PIN, unclosed break). |
| `REJECTED` | Explicitly denied by server validation or supervisor decision (reason retained; audit event recorded). |
| `CONFLICT` | Competing online/offline event or revoked device state detected; requires explicit resolution. |
