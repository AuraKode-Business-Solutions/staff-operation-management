# Phase 1 Product Specification

> Source plan: [Staff-Operations-Development-Plan.md](../Staff-Operations-Development-Plan.md)
> Status: Phase 1 (Product specification and engineering foundation)

## 1. Objective and Scope

The Staff Operations Platform is a single multi-tenant TypeScript application designed to run across offices, retail branches, warehouses, hospitality teams, service businesses, and field sales organizations. Every business runs the same deployed codebase and PostgreSQL schema; differences are expressed through templates, capability flags, workplaces, and effective-dated typed policies.

### In scope for Phase 1
- Roles, use cases, data ownership, calculation vocabulary, error states, and phase dependencies.
- Local development and staging configuration templates (`.env.example`, `.env.staging.example`).
- Docker Compose configuration for local PostgreSQL (with separate migration and restricted runtime roles).
- Next.js App Router + React + TypeScript + Tailwind CSS foundation with minimal verification UI and `/api/v1/health` + `/api/v1/ready` endpoints.
- Separate long-running Node.js worker entry point (`worker/index.ts`) backed by `pg-boss` and PostgreSQL.
- Prisma schema and checked-in SQL migration including composite tenant-aware constraints, check constraints, reporting indexes, and PostgreSQL Row-Level Security (RLS) policies.
- Synthetic demo fixtures for an office, a retailer, and a distributor with field reps—including `owner`, `manager`, `employee`, and `disconnected kiosk` test accounts—strictly isolated from production data.
- Unit, real-PostgreSQL integration (including RLS tenant isolation checks), and Playwright smoke test foundation.
- GitHub Actions CI workflow (lint, typecheck, unit tests, DB migration & integration tests, build, worker build).

### Explicitly deferred to later phases
- Organization onboarding UI/API, org switching, invites, CSV import, Better Auth sessions, MFA, and scoped RBAC enforcement (**Phase 2**).
- Workplace/site CRUD, starter template application flows, effective-dated policy editor & preview (**Phase 3**).
- Rosters, shifts, weekly offs, holiday calendars, swaps (**Phase 4**).
- Attendance punches, geolocation verification, geofence decision engine, missed-punch review (**Phase 5**).
- Breaks, net work time calculation execution, late/early/overtime enforcement, exception queues (**Phase 6**).
- Leave types, balances, accruals, approvals, employee self-service portal (**Phase 7**).
- Full-screen kiosk UI, PIN/badge auth, POS adapters, IndexedDB offline outbox, service worker (**Phase 8**).
- Pay rates, proration, rounding execution, dues ledger, payroll preview (**Phase 9**).
- Payroll approval, closing, immutable snapshots, XLSX exports, payment recording (**Phase 10**).
- Field assignments, customer/job-site visits, QR/photo/signature capture (**Phase 11**).
- Visit outcomes, orders, collections, expenses, checklists, equipment handover (**Phase 12**).
- Dashboards, reports, drill-downs, permission-scoped exports, notifications (**Phase 13**).
- Load testing, backup/restore drills, retention automation, production readiness (**Phase 14**).
- Internal pilot and parallel payroll acceptance cycle (**Phase 15**).

---

## 2. Roles and Scoped Responsibilities

Every person holds a `UserAccount` and zero or more `OrganizationMembership` rows. A person can belong to multiple organizations with different roles. Paired kiosk devices authenticate with their own device scope (deferred to Phase 8).

| Role | Scope | Primary Responsibilities | Target Phase |
|---|---|---|---|
| **Platform Operator** | Cross-tenant (operational only) | Infrastructure, migrations, backups, job queue health, incident response. No routine access to tenant salary/location data without explicit break-glass audit. | Phases 1, 14 |
| **Organization Owner (`OWNER`)** | Full organization | Organization settings, capability toggles, role grants, branch management, policy publishing, payroll final approval/reopen, audit review. | Phase 2+ |
| **Admin (`ADMIN`)** | Organization (or delegated subset) | Employee directory, CSV imports, workplaces, templates, policy drafts/publishing, rosters, device pairing and revocation. | Phases 2–4, 8 |
| **Branch / Team Manager (`MANAGER`)** | Assigned workplaces and/or reporting line | Shift rosters, coverage checks, attendance exception reviews, missed-punch/correction reviews, leave approvals, overtime approvals, field assignments and visit reviews. | Phases 2, 4–7, 11–12 |
| **HR / Payroll Officer (`HR_PAYROLL`)** | Organization (people + pay setup) | Employee lifecycle, pay rate history, payroll previews, discrepancy checks, payroll period preparation, adjustment requests. | Phases 2, 9–10 |
| **Finance / Payer (`FINANCE`)** | Organization (settlements) | Separate permission from payroll approval/export. Records payments, partial settlements, advances/repayments, and reconciles dues. | Phases 9–10 |
| **Employee (`EMPLOYEE`)** | Self only | View assigned shifts, clock in/out, view attendance history, submit missed-punch/correction/leave requests, view own statements and dues. | Phases 5–7, 10 |
| **Field Rep (`FIELD_REP`)** | Self + assigned territory/work orders | View assigned customer/job-site visits, check in/out with location/QR, capture outcomes/orders/collections/expenses, sync offline pending events. | Phases 11–12 |
| **Paired Kiosk Device (`KIOSK`)** | Single assigned workplace | Shared counter/branch punch capture via PIN or badge. Separate device session with pairing, expiration, rate limits, and revocation. Never holds org-wide user permissions. | Phase 8 |

**Separation of duties (enforced starting Phase 10):** payroll approval, XLSX export, and payment recording are distinct permissions.

---

## 3. Core Use Cases (Mapped to Phases)

| ID | Use Case | Actors | Phase |
|---|---|---|---|
| UC-01 | Verify system health, database connectivity, worker heartbeat, and RLS isolation | Platform Operator / CI | **1** |
| UC-02 | Onboard organization, invite staff, switch orgs, deactivate employees, import CSV | Owner, Admin | 2 |
| UC-03 | Configure branches/sites, apply starter template, publish effective-dated policies, preview resolution | Admin | 3 |
| UC-04 | Build and publish rotating/overnight/split rosters, holidays, and approve shift swaps | Admin, Manager, Employee | 4 |
| UC-05 | Clock in/out with geolocation, evaluate geofence & accuracy, review uncertain punches | Employee, Manager | 5 |
| UC-06 | Compute presence, breaks, net work time, late/early marks, overtime candidates, and corrections | System, Worker, Manager | 6 |
| UC-07 | Manage leave balances, half-days, holiday overlaps, cancellation reversals, concurrent approvals | Employee, Manager | 7 |
| UC-08 | Pair/revoke branch kiosk, punch rapidly via PIN/badge, capture offline events and sync idempotently | Admin, Employee, Kiosk | 8 |
| UC-09 | Configure effective-dated pay rates, calculate proration/dues/advances, run deterministic preview | HR/Payroll, Owner | 9 |
| UC-10 | Review, approve, lock payroll period, snapshot inputs, export XLSX, record payments, reopen/adjust | Owner, HR/Payroll, Finance | 10 |
| UC-11 | Assign territories/customers, execute geotagged/QR field visits, sync offline visits | Manager, Field Rep | 11 |
| UC-12 | Record visit outcomes, orders, collections, follow-ups, expenses, checklists, equipment handover | Field Rep, Manager | 12 |
| UC-13 | Filter/drill down live dashboards, export scoped XLSX reports, receive inbox/daily summaries | Owner, Manager, HR, Finance | 13 |
| UC-14 | Restore staging DB from backup, run synthetic load test, recover failed jobs without duplicates | Platform Operator | 14 |
| UC-15 | Run parallel live internal payroll cycle and verify zero unexplained discrepancies | Internal Team | 15 |

---

## 4. Data Ownership and Tenant Isolation

Every tenant-owned business table carries `organization_id` and enforces tenant isolation through:
1. Application-level explicit predicates derived from verified session/device context (Phase 2+).
2. Composite unique keys `(organization_id, id)` and composite foreign keys so cross-tenant links fail at the database level.
3. PostgreSQL Row-Level Security (`ENABLE` + `FORCE ROW LEVEL SECURITY`) keyed on transaction-local `app.current_organization_id` (`set_config(..., true)`). Missing context fails closed.
4. Separate migration credentials (`app_migrator`) and restricted runtime credentials (`app_runtime`, `NOBYPASSRLS`).

| Entity / Domain | Tenant-Owned | Primary Owner Role | Introduced |
|---|---|---|---|
| `organizations` | Root tenant record (`id` = tenant) | Owner | **Phase 1** |
| `organization_capabilities` | Yes (`organization_id`) | Owner | **Phase 1** |
| `workplaces` | Yes (`organization_id`) | Admin | **Phase 1** |
| `departments` | Yes (`organization_id`) | Admin | **Phase 1** |
| `user_accounts` | Global identity (links via membership) | Platform / Self | **Phase 1** |
| `organization_memberships` | Yes (`organization_id`) | Owner | **Phase 1** |
| `employees` | Yes (`organization_id`) | HR / Admin | **Phase 1** |
| `device_registrations` | Yes (`organization_id`) | Admin | **Phase 1** |
| `system_audit_events` | Yes when `organization_id` is set | System / Owner (read) | **Phase 1** |
| `worker_heartbeats` | No (operational queue proof) | Platform Operator | **Phase 1** |
| Better Auth sessions & invites | Global auth + tenant invite | Platform / Owner | Phase 2 |
| Policies & published versions | Yes | Admin | Phase 3 |
| Rosters, shifts, holidays, swaps | Yes | Admin / Manager | Phase 4 |
| Raw punch events & attendance sessions | Yes (append-only raw events) | System / Manager | Phases 5–6 |
| Leave ledger & requests | Yes (append-only ledger) | HR / Manager | Phase 7 |
| Offline event outbox / sync receipts | Yes (unique event IDs) | Device / System | Phase 8 |
| Pay rates, dues ledger, payroll runs & snapshots | Yes (immutable closed runs) | HR / Owner / Finance | Phases 9–10 |
| Customers, territories, visits, outcomes, expenses | Yes | Manager / Field Rep | Phases 11–12 |
| Notifications & exports | Yes | System / Scoped Roles | Phase 13 |

### Sensitive data logging rules
- Precise GPS coordinates, salary/rate amounts, PII tokens, and PIN/badge values must **never** appear in general application logs, worker logs, or alert payloads.
- Structured logs include `correlationId`, `organizationId` (when scoped), `actorType`, `errorCode`, and duration.

---

## 5. Standard Error States and Taxonomy

All API route handlers (`/api/v1/*`) and domain module results use a consistent error envelope:

```json
{
  "error": {
    "code": "CONFLICT",
    "message": "Human-readable safe summary.",
    "correlationId": "uuid-or-request-id",
    "details": {}
  }
}
```

| Error Code | HTTP Status | Retryable | Meaning / Trigger |
|---|---|---|---|
| `VALIDATION_ERROR` | 400 | No | Zod schema or domain invariant validation failed (field-level details returned). |
| `UNAUTHORIZED` | 401 | No | Missing, expired, or revoked user/device session (Phase 2/8). |
| `FORBIDDEN` | 403 | No | Authenticated actor lacks required permission or workplace/team scope. |
| `TENANT_SCOPE_MISMATCH` | 403 | No | Attempted access/link across organization boundaries (also caught by DB RLS/FK). |
| `CAPABILITY_DISABLED` | 403 | No | Requested operation belongs to a disabled organization capability module. |
| `NOT_FOUND` | 404 | No | Record does not exist within the caller's visible scope. |
| `CONFLICT` | 409 | Conditional | State transition conflict, overlapping roster/leave, or concurrent balance spend. |
| `IDEMPOTENCY_CONFLICT` | 409 | No | Same unique event ID submitted with materially different payload. |
| `POLICY_AMBIGUOUS` | 422 | No | Overlapping effective-dated policy rules exist for the same scope. |
| `RATE_LIMITED` | 429 | Yes | Too many requests (e.g., kiosk PIN attempts or sync bursts). |
| `DEPENDENCY_UNAVAILABLE` | 503 | Yes | PostgreSQL, queue (`pg-boss`), or object storage temporarily unreachable. |
| `INTERNAL_ERROR` | 500 | Conditional | Unexpected failure; internals redacted in response and logged by `correlationId`. |

---

## 6. Phase Dependency Graph

```text
Phase 1 (Foundation, schema baseline, RLS, worker, CI, fixtures)
  └── Phase 2 (Orgs, directory, Better Auth, scoped permissions)
        └── Phase 3 (Workplaces, templates, effective-dated policies)
              ├── Phase 4 (Rosters, shifts, holidays)
              │     ├── Phase 5 (Employee attendance, geofencing)
              │     │     └── Phase 6 (Breaks, net hours, policy enforcement)
              │     │           ├── Phase 7 (Leave & self-service)
              │     │           ├── Phase 8 (Kiosk, POS adapter, offline outbox)
              │     │           └── Phase 9 (Pay rates, salary calc, dues ledger)
              │     │                 └── Phase 10 (Payroll approval, lock, XLSX exports)
              └── Phase 11 (Field assignments & geotagged visits)
                    └── Phase 12 (Outcomes, orders, collections, expenses, checklists)
                          └── Phase 10 (Hooks approved reimbursements/incentives)
                                └── Phase 13 (Reports, dashboards, notifications)
                                      └── Phase 14 (Reliability, privacy, load, restore)
                                            └── Phase 15 (Internal pilot & acceptance)
```
