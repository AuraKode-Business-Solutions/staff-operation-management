# Synthetic Fixtures and Deferred Scenarios

## 1. Strict Separation from Production Data

All synthetic demo data lives inside `fixtures/synthetic-tenants.ts` and is loaded **only** by `prisma/seed.ts`.

Safety guarantees:
- **Hard production guard:** `prisma/seed.ts` immediately aborts with a non-zero exit code if `NODE_ENV === 'production'` OR `ALLOW_SYNTHETIC_FIXTURES !== 'true'`.
- **Database provenance:** Synthetic organizations, user accounts, and device registrations explicitly set `is_synthetic = true`.
- **Non-routable synthetic emails:** All test emails use the `.example.invalid` TLD (RFC 2606 / 6761) so real emails can never be sent accidentally.
- **No real credentials or secrets:** Phase 1 defers Better Auth authentication to Phase 2. No passwords, API keys, or PIN hashes are committed in fixtures.
- **No runtime imports:** Application code under `src/` and `worker/` never imports from `fixtures/`.

---

## 2. Synthetic Tenant Profiles

Every subsequent phase (Phases 2–15) can be exercised against these three businesses in the same database schema:

### Tenant 1: Northstar Office Systems (`office`)
- **Slug:** `northstar-office`
- **ID:** `11111111-1111-4111-8111-111111111111`
- **Template:** `OFFICE` | **Timezone:** `Asia/Kolkata` | **Currency:** `INR` | **Rounding:** `HALF_UP`
- **Workplaces:**
  - `HQ-BLR` (`OFFICE`, 50 m geofence, synthetic placeholder coordinates)
- **Departments:** `ENG` (Engineering), `OPS` (People & Operations)
- **Enabled capabilities:** `employee_portal`, `shifts`, `geofence`, `breaks`, `leave`, `payroll`
- **Disabled capabilities:** `kiosk`, `field_sales`, `expenses`
- **Representative staff:** Owner, Branch/Team Manager, Employee (desk worker)

### Tenant 2: Crestline Retail Group (`retail`)
- **Slug:** `crestline-retail`
- **ID:** `22222222-2222-4222-8222-222222222222`
- **Template:** `RETAIL` | **Timezone:** `Asia/Kolkata` | **Currency:** `INR` | **Rounding:** `HALF_UP`
- **Workplaces:**
  - `STORE-IND` — Indiranagar Store (`RETAIL_BRANCH`, 50 m geofence)
  - `STORE-KOR` — Koramangala Store (`RETAIL_BRANCH`, 50 m geofence)
- **Departments:** `SALES` (Store Sales), `MGMT` (Store Management)
- **Enabled capabilities:** `employee_portal`, `shifts`, `geofence`, `breaks`, `kiosk`, `leave`, `payroll`
- **Disabled capabilities:** `field_sales`, `expenses`
- **Representative devices:**
  - `KIOSK-IND-01` — Indiranagar Counter Kiosk (`CONNECTED`)
  - **`KIOSK-KOR-01` — Koramangala Counter Kiosk (`DISCONNECTED`)** ← canonical disconnected kiosk test fixture
- **Representative staff:** Owner, Store Manager (scoped to Indiranagar branch), Store Associate (employee)

### Tenant 3: Meridian Distribution & Field (`warehouse_distribution`)
- **Slug:** `meridian-distribution`
- **ID:** `33333333-3333-4333-8333-333333333333`
- **Template:** `WAREHOUSE_DISTRIBUTION` | **Timezone:** `Asia/Kolkata` | **Currency:** `INR` | **Rounding:** `HALF_UP`
- **Workplaces:**
  - `WH-PEENYA` — Peenya Central Warehouse (`WAREHOUSE`, 100 m geofence)
  - `TERR-SOUTH` — Bengaluru South Territory (`FIELD_TERRITORY`, 250 m default)
  - `CUST-METRO-01` — Metro Mart South (`CUSTOMER_SITE`, 75 m geofence — distinct from attendance workplace)
- **Departments:** `WH` (Warehouse Operations), `FIELD` (Field Sales)
- **Enabled capabilities:** `employee_portal`, `shifts`, `geofence`, `breaks`, `kiosk`, `field_sales`, `leave`, `expenses`, `payroll`
- **Representative staff:** Owner, Warehouse/Field Manager, Warehouse Operator (employee), Field Sales Rep (`FIELD_REP`)

---

## 3. Canonical Phase 1 Test Accounts

The Phase 1 plan requires establishing **owner**, **manager**, **employee**, and **disconnected kiosk** test accounts:

| Account Type | Tenant | Synthetic Email / Device Code | Role / Status | Notes |
|---|---|---|---|---|
| **Owner** | Northstar Office | `owner.northstar@example.invalid` | `OWNER` (`ACTIVE`) | Full org fixture account. Also holds a secondary `ADMIN` membership in Crestline Retail to exercise multi-org switching in Phase 2! |
| **Manager** | Crestline Retail | `manager.indiranagar@example.invalid` | `MANAGER` (`ACTIVE`, scoped to `STORE-IND`) | Exercises branch-scoped manager visibility in Phase 2+ (must not see `STORE-KOR` records). |
| **Employee** | Northstar Office | `employee.northstar@example.invalid` | `EMPLOYEE` (`ACTIVE`) | Standard weekday desk employee fixture. |
| **Disconnected Kiosk** | Crestline Retail | `KIOSK-KOR-01` (`device_registrations`) | `KIOSK` (`DISCONNECTED`, `lastHeartbeatAt = null`) | Exercises disconnected kiosk handling, pending offline queue, and reconnect/sync flows once Phase 8 lands. |

Additional fixture accounts exist for Retail Owner, Retail Associate, Distributor Owner, Distributor Manager, Warehouse Operator, and Field Sales Rep (`fixtures/synthetic-tenants.ts`).

---

## 4. Deferred Scenarios (Depending on Later Phases)

All of the scenarios below are intentionally **NOT** implemented in Phase 1. They are documented here so every future phase knows how to validate against the Phase 1 fixtures.

| Scenario | Fixture Used | Target Phase | Dependency / Reason Deferred |
|---|---|---|---|
| Sign-in, database session cookies, MFA, password/magic-link auth | All user accounts | Phase 2 | Better Auth integration is scheduled for Phase 2. |
| Multi-org switching (`owner.northstar` switching between Northstar and Crestline) | `owner.northstar@example.invalid` | Phase 2 | Requires authenticated membership session and org-switcher UI. |
| Branch-scoped manager isolation (`manager.indiranagar` cannot read `STORE-KOR` URLs/IDs/exports) | Crestline Retail | Phase 2 | Requires API authorization middleware + export endpoints. (DB-level cross-tenant RLS is already tested in Phase 1.) |
| CSV staff import with preview & row-level errors | All tenants | Phase 2 | Directory import workflow belongs to Phase 2. |
| Apply starter template & publish effective-dated policy overrides | Office / Retail / Distributor | Phase 3 | Policy tables, versioning, and preview engine belong to Phase 3. |
| Publish 2-week rotating/overnight roster, alternating weekly offs, shift swaps | Crestline Retail, Meridian Warehouse | Phase 4 | Roster & shift revision tables belong to Phase 4. |
| Office 50 m geofence punch (inside, outside, boundary overlap, denied GPS, alternate site) | Northstar Office (`HQ-BLR`) | Phase 5 | Attendance event log & server-side distance engine belong to Phase 5. |
| Fixed 60 m lunch deduction vs actual break punches, grace threshold, unclosed break, approved overtime | Northstar Office, Meridian Warehouse | Phase 6 | Calculation execution engine & exception queue belong to Phase 6. |
| Half-day leave overlap, cancellation reversal, concurrent approval race condition | Northstar Office | Phase 7 | Leave ledger & self-service portal belong to Phase 7. |
| Rapid kiosk PIN/badge turnover, revoked kiosk rejection, **disconnected kiosk offline punch queue & idempotent sync** | Crestline Retail (`KIOSK-IND-01`, `KIOSK-KOR-01`) | Phase 8 | Kiosk UI, device session auth, POS adapter, IndexedDB outbox & service worker belong to Phase 8. |
| Mid-month hire proration, rate change mid-period, advance/repayment, reimbursement, partial settlement | Northstar Office, Meridian | Phase 9 | Pay rate history & dues ledger belong to Phase 9. |
| Payroll approval, period lock, immutable snapshot, XLSX export, post-close adjustment | All tenants | Phase 10 | Payroll run/snapshot & ExcelJS export belong to Phase 10. |
| Assign customer visit (`CUST-METRO-01`), geotagged/QR check-in/out, offline rep sync, restricted territory check | Meridian Distribution (`FIELD_REP`) | Phase 11 | Customer sites, work orders, and visit check-in belong to Phase 11. |
| Visit outcome → order/collection/follow-up, receipt expense upload rolling into payroll once | Meridian Distribution | Phase 12 | Outcomes, expenses, object storage, and checklists belong to Phase 12. |
| Role-scoped dashboards, denominator-annotated conversion rates, audit & XLSX reports | All tenants | Phase 13 | Reporting queries & notification inbox belong to Phase 13. |
| Synthetic load test, backup/restore into staging, job retry idempotency | All tenants | Phase 14 | Reliability & deployment readiness phase. |
| Full parallel internal attendance-to-payroll cycle | Internal pilot org | Phase 15 | Final acceptance phase before commercialization decision. |
