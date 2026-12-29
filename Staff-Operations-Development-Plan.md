# Staff Operations Platform Development Plan

**Objective.** Build a single staff operations application that can run across offices, retail branches, warehouses, hospitality teams, service businesses, and field sales organizations. Use it internally and complete a full attendance-to-payroll test cycle before deciding whether to sell it.

**Build approach.** Deliver the phases in order, with a working application and a clear acceptance gate after each phase. Build attendance, approvals, reporting, and payroll on shared people, location, and policy records. Every configured business should run the same deployed application and database schema.

## Recommended technology stack

| Layer | Decision and rationale |
|---|---|
| Web and mobile | Next.js App Router with React and TypeScript. Use a responsive PWA for managers, employees, and kiosks. Build for desktop admin and inexpensive Android devices first, and verify iPhone behavior on real devices. |
| UI and forms | Tailwind CSS, shadcn/ui components, React Hook Form and Zod. Reuse design tokens and accessible components across workspaces. |
| Backend | Next.js server-side domain modules and versioned REST route handlers for kiosk, offline sync, and integration endpoints. Keep business logic outside React, request handlers, and jobs. A long-running Node.js process runs asynchronous jobs. |
| Database | PostgreSQL with Prisma and checked-in migrations. Use SQL migrations for composite constraints, reporting indexes, and tenant isolation policies. Store monetary values as integer minor units with an explicit currency and rounding rule. |
| Identity and authorization | Better Auth with database-backed sessions. Store organization membership, employee links, and scoped permissions in the application. Require MFA for privileged production users. Device sessions have their own scope, pairing, expiration, and revocation. |
| Location and offline | Browser Geolocation over HTTPS, a server-side distance calculation, IndexedDB for a minimal local queue, and a service worker for the kiosk/employee shell. Start with circular geofences using stored coordinates. Add PostGIS or native clients if later requirements justify them. |
| Jobs, files, exports | pg-boss for PostgreSQL-backed jobs, private S3-compatible object storage for files, and ExcelJS for XLSX exports. Use short-lived file access after permission checks. |
| Testing and environments | pnpm, Docker Compose for local services, Vitest, a real PostgreSQL integration suite, Playwright, and manual device testing. Use GitHub Actions for CI and separate staging and production databases and storage. Deploy web and worker containers together with managed PostgreSQL when moving beyond local testing. |

Start with one TypeScript repository. Suggested structure is `src/app` for UI and entry points, `src/modules` for business domains, `src/server` for shared server infrastructure, `worker` for job execution, `prisma` for migrations, and `tests` for integration and end-to-end tests. Pin supported versions in Phase 1 after validating compatibility. Confirm that field conditions and target devices support the required PWA flows before committing to browser-only kiosk hardware integrations.

## How the same product supports different businesses

### Configuration hierarchy

1. **Organization.** The tenant boundary. Its onboarding captures working timezone, currency, business locations and the starter template.
2. **Capability settings.** Enable the employee portal, shifts, geofence, breaks, kiosk, field sales, leave, expenses, and pay independently where their dependencies permit. Disabling a module stops new authorized operations while preserving eligible historical records and linked reports. Enforce configuration in the API and worker as well as the UI.
3. **Workplaces and teams.** Define branches, offices, warehouses, counter devices, field territories, departments, and managers. An employee may work at several sites or belong to multiple teams. Each scheduled shift retains its assigned location and policy reference.
4. **Policies.** Use typed, validated settings for permitted attendance methods, radius, grace periods, holiday calendars, break handling, overtime, leave, and pay items. Resolve attendance policies by explicit shift assignment, employee override, team rule, branch rule, then organization default. Store leave and payroll resolution rules by domain. Reject ambiguous overlaps for the same scope, preview impact, and use an effective date and version for published changes.
5. **Templates.** Templates prefill the organization settings. They can be edited without importing another schema or creating separate code paths. An industry label may help onboarding and display terminology. Permissions and calculation behavior come from actual configuration.

| Starter template | Example configuration |
|---|---|
| Office | Weekday shifts, 50 m office geofence, fixed lunch deduction, approved remote attendance, leave and payroll |
| Retail | Multi-branch rosters, kiosk punches, alternating weekly offs, and branch-level managers |
| Warehouse and distribution | Rotating shifts, shared kiosk or geofence, approved overtime, and optional field sales for reps |
| Hospitality | Overnight rosters, department scheduling, kiosk attendance and daily coverage |
| Field sales and services | Customer or job-site check-ins, territory assignments, visit outcomes, expenses, follow-ups, and optional branch attendance |

**Customization rule.** When a business asks for a variation, group it into one of three implementation paths: a reusable typed policy, a reusable module, or an integration adapter. For example, changing late tolerance is a policy edit, task checklists are a module, and connecting a particular POS is an adapter. Configure permitted labels and visit fields through typed options. Keep payroll formulas and approval logic inside supported, testable rule types.

### Data model and invariants

- **Identity and scopes.** The central records are organizations, memberships, employees, managers, branches, work locations, departments, teams, and roles. A person can belong to multiple organizations with different permissions. Every tenant-owned row carries an organization ID, and cross-record links use tenant-aware constraints. Derive tenant context from authenticated membership or a paired device, and scope reads, writes, jobs, exports, and caches alike.
- **Isolation.** Use explicit tenant predicates and PostgreSQL row-level security for tenant-owned business tables. Set the verified tenant ID transaction-locally in the same Prisma transaction as the query. Test policies using the application's restricted DB role. Separate migration credentials from runtime credentials, scope file paths and signed downloads, and run jobs with verified tenant context.
- **Time.** Store punch instants in UTC and shift schedules in the assigned site's IANA timezone. Give overnight shifts a stable work-date owner and retain the timezone used to derive it. Keep original device time and server receipt time when syncing offline.
- **Attendance.** Append raw punch events and derive sessions, breaks, payable time and exceptions. Corrections append approved adjustments and retain who changed what and why. Pair offline and online retries with unique event IDs and idempotent writes. Use database constraints or transactional locks for concurrent changes to a single session.
- **Approval and pay.** Define explicit request states and transitions. Record who initiated and approved the action. A closed payroll period uses a snapshot of resolved policies and calculation inputs. Later corrections create a reviewed adjustment or follow a controlled reopening flow with a new revision and export.
- **Privacy.** Collect location at configured punches or visits. Apply scoped access and retention settings to location, pay data and attachments. Keep precise locations and salary amounts out of general logs and alerts. Provide offline pending states and supervisor review when a signal is uncertain. Keep route capture outside the browser core, with a separate native feasibility and privacy decision if there is a demonstrated internal use case.

## Fifteen development phases

### 1. Product specification and engineering foundation
Document roles, use cases, data ownership, calculation vocabulary, error states and dependencies. Agree how to classify late arrival, net working time, payable days, wages versus payments, and a completed visit. Create local dev and staging setup, CI, separate app and worker entry points, migration checks and synthetic demo fixtures. Establish an owner, manager, employee and disconnected kiosk test account.
**Acceptance.** A fresh checkout can start the system and run CI. Test fixtures cover an office, a retailer, and a distributor with field reps. Every subsequent phase can be exercised against these fixtures.

### 2. Organizations, employee directory and permissions
Build organization onboarding and switching, invites, staff profiles, employment type, join/exit dates, reporting lines, branch and department assignments, employee activation and deactivation, scoped roles, and audit events. Provide validated CSV imports with a preview and row-level errors. A deactivated employee loses access while historical records remain visible to authorized roles. Add organization and module settings foundations.
**Acceptance.** An owner sees their branches, a branch manager sees assigned teams, and an employee sees their own records. A person with memberships in two organizations can switch between them. Automated tests verify that URLs, exports, and record IDs cannot bypass the scope.

### 3. Workplaces, templates and policy configuration
Build branch and site management, coordinate entry, remote workplace permissions, effective-dated policies, starter templates and a policy preview for an employee on a chosen date. Support configurable geofence radii with a 50 m default. Track policy draft, published version, author and effective date. Add permission-filtered module menus and enforce the same capability rules server-side.
**Acceptance.** An admin can onboard a retail branch and a field team from templates, then change grace periods, dimensions of access, and attendance methods without a deployment. Publishing changes applies to the intended effective dates and leaves historical results reproducible.

### 4. Rosters, shifts and holiday calendars
Implement fixed, flexible, rotating, split where needed, and overnight schedules. Build weekly offs, branch holidays, shift assignments, bulk publish, change notifications, coverage view and shift swap requests. Show schedule conflicts before publishing. Persist published shift revisions so attendance can reference the schedule applicable at the time.
**Acceptance.** An admin can publish a two-week roster across branches. An overnight shift crosses midnight correctly, an approved swap changes both assignments, and managers can spot unfilled coverage.

### 5. Employee attendance and office geofencing
Build clock-in, clock-out, attendance history and authorized alternate work locations. Record method, scheduled site, permissions, event time and location accuracy. Compute distance server-side. Use an explicit acceptance and review policy for accuracy and proximity. Example starting behavior: accept when the reported accuracy circle fits inside the geofence, mark clearly outside points as outside, and send overlapping or unavailable readings to review. Treat device geolocation as a signal rather than identity verification. Support missed-punch requests and manager review.
**Acceptance.** Real device tests cover a punch inside the radius, outside the radius, near the boundary, denied permission, poor GPS, an approved alternate site, and duplicate requests. The employee sees the decision and how to request review.

### 6. Breaks, hours and policy enforcement
Add fixed lunch deduction, actual break punches, and a per-policy choice that prevents double deductions. Calculate presence, net work time, late arrival, early departure, minimum hours exceptions, and overtime candidates. Build a manager exception queue, correction requests, decision notes and daily records. Map attendance outcomes explicitly to payable time. Put any rule-driven deduction behind configured rules, calculation preview and final payroll review.
**Acceptance.** Verified cases cover grace thresholds, unclosed breaks, missed punches, late/early marks, split and overnight work, and overtime approval. Correcting the same record twice stays auditable and produces consistent totals.

### 7. Leave and employee self-service
Build leave types, opening balances, configurable accrual or grants, carryover where configured, half-days, unpaid leave, holiday overlap checks, cancellations and manager approvals. Show coverage before approval and preserve an auditable leave ledger. Consolidate the employee portal with schedules, history, requests, balance and upcoming holidays.
**Acceptance.** Approved half-day leave reconciles with a partial shift, cancellation reverses the balance correctly, and two simultaneous approvals cannot spend the same remaining balance. Managers can see coverage and employees can track decisions.

### 8. Kiosk, POS attendance and offline capture
Build a full-screen branch kiosk with enrollment, per-device scope, PIN and supported badge input, immediate confirmation, rate limits and revocation. Define the POS attendance adapter and a tested sample integration using a sandbox or simulator. Add the first live connector only when a real test POS and authorized credentials are available. Add an IndexedDB outbox for eligible punch and visit events with pending/rejected/confirmed states, safe retry, conflicts and sync on reopen or reconnect. Validate offline PIN and device rules separately. Where a credential cannot be verified offline, record the attempt only as pending supervisor review or require reconnect.
**Acceptance.** Test a shared device with rapid staff turnover, a revoked kiosk, a power loss/reopen, duplicate sync and conflicting online activity. Confirm persisted events recover on actual devices and reconcile against raw events. Record which POS flows have been tested with actual hardware.

### 9. Pay rates, salary calculations and employee dues
Support effective-dated monthly and hourly rates, configured proration and rounding, approved overtime, allowances, incentives, unpaid leave, one-time deductions, advances and repayments, reimbursements, partial payments and outstanding balances. Use a ledger to distinguish earned amounts, adjustments and payments. Build a preview from approved inputs with an explanation for each pay line. Test rates that change mid-period and make rate history available only to authorized users.
**Acceptance.** HR reconciles sample payroll periods manually. Test one mid-month hire, a rate change, partial settlement, approved overtime, a salary advance and a reimbursement. Re-running an identical preview produces identical line items and totals.

### 10. Payroll approval, closing and exports
Build period setup, discrepancy checks, review and approval, period lock, immutable run snapshots, controlled adjustments or reopening, payroll-ready XLSX, employee statements, payment recording and reconciliation. Connect approved visit incentives and expense reimbursements when those modules become available. Separate approval, export and payment permissions. Include a detailed input trace for every line.
**Acceptance.** Compare the first finalized export to a manually verified sample, confirm employee statement access, verify that closed runs remain stable after a policy edit, and handle a retroactive correction through a tracked revision or later adjustment. Any statutory calculation would require a separately verified jurisdiction-specific rule set before it can be enabled.

### 11. Field assignments and geotagged visits
Add customers, job sites, territories, work orders or visit plans, daily and recurring assignments, and reassignment. Enable visit check-in/out with geofence or site QR as configured, optional photos or customer sign-off, reported accuracy and time, and capture of pending offline visits. Distinguish temporary field locations from attendance workplaces and let organizations explicitly decide whether a visit also counts for attendance.
**Acceptance.** A manager can assign a visit, a rep can complete it at a customer site, and a disconnected rep can sync it later. Reviewers see provenance and attachment permissions. A rep cannot complete a different team's restricted work order.

### 12. Field outcomes, tasks, expenses and operational add-ons
Add configurable visit outcomes, follow-ups with owners and due dates, orders and collections with references, import/export integration adapters, travel and mileage claims, receipt uploads, and manager approval. Roll approved reimbursements and configured incentives into payroll inputs with source IDs. Add onboarding checklists, job/task checklists, document expiry reminders, equipment assignment and handover, and role-specific dashboard activity. Use visit points or declared mileage with review. If continuous tracking becomes a confirmed requirement, first validate a native client, device permissions, retention and visible employee controls on a separate test branch.
**Acceptance.** A visit can create an order, a collection and a follow-up. An approved expense appears once in payroll and a changed claim has a review trail. A manager can confirm asset return and onboarding completion from the employee record.

### 13. Reports, dashboards and notifications
Ship live branch attendance and shift coverage, absence, late/early trends, exceptions and resolution, break and overtime reports, leave balances and utilization, payroll variance and outstanding dues, reimbursements, field visit completion, productive visits, conversion, orders, collections and overdue follow-ups. Provide filters, drill-downs, permission-scoped XLSX exports and an audit report. Add an in-app inbox, reminders, and daily summaries. For shared rate metrics specify the denominator and show underlying counts.
**Acceptance.** Three roles see the appropriate view of the same data. Every important total drills down to source records, the exports match the chosen filters, and a benefit such as a paid reimbursement is not counted twice after job retries.

### 14. Reliability, privacy controls and deployment readiness
Review role and tenant isolation, file access, retention, backup and restore, job retries, idempotency, failure alerts, index usage and browser accessibility. Measure representative report and punch traffic using synthetic data. Exercise a deployment and migration, restore a database backup into staging, and confirm that failed jobs can be resolved without duplicating notifications or payments. Verify mobile, desktop and kiosk flows on supported devices. Record admin setup and recovery steps.
**Acceptance.** Tenant boundary and restore tests pass, load-test bottlenecks have owners, and CI captures key regressions. Establish supported-device and integration matrices with observed results and a documented recovery procedure.

### 15. Internal pilot and product acceptance
Run real internal use alongside the existing attendance and salary process for at least one complete payroll cycle. Test multiple configurations with synthetic employees when the internal team cannot exercise retail, warehouse or hospitality scenarios. Reconcile punches, work hours, leave, reimbursements, dues and closed payroll exports against the baseline. Run field visits and offline recovery on real phones, log issues and retrain or change the workflow where appropriate. Keep a dated decision log for corrections and repeat failed acceptance cases.
**Acceptance.** No unexplained discrepancies in sampled or finalized payroll. Verify scenarios for unauthorized access, repeat punches, missing clock-out, overlapping leave, rejected location, kiosk outage, offline backlog and post-close payroll correction. Review each unresolved issue with the internal owner and record the readiness decision before any commercialization work.

## Instructions for the AI coding agent

- Implement the current phase through its normal entry points. Trace UI actions into authorization, domain logic, persistence, audit, and user feedback. Use reversible migrations where practical and preserve existing tenant data.
- At the beginning of each phase, identify its dependencies and translate the acceptance gate into concrete scenarios. Ask only about decisions that materially affect product scope or irreversible data changes. Record defaults and assumptions.
- Validate requests and policy versions at the server boundary. Keep decision logic in the domain layer so the app, kiosk, import, and worker reach the same result. Ensure that retries cannot create duplicate events or financial entries.
- Use integration tests for tenant and role scope, concurrency, geofence decisions, date boundaries, corrections, offline replay and frozen payroll. Use calculation fixtures with expected raw events, working minutes, payable amounts, and resulting ledger entries.
- End each phase with working instructions, a migration and test summary, a brief demo script and known gaps. Label externally dependent verification as pending until observed. Keep synthetic test accounts and data out of production.
- Prioritize the first full vertical workflow once its prerequisites exist: create a tenant, assign a shift and policy, clock in and out, resolve an exception, approve leave and overtime, preview pay, close the period, and reconcile the export.

## Internal evaluation

Track how often employees can punch successfully on the first attempt, how many exceptions need manual review, how long managers spend closing attendance, and how long HR spends reconciling pay. Keep the approved manual figures next to the product export for the pilot. Review accuracy and time saved by workflow, along with any tasks staff still do in spreadsheets or messages. Use those observations to decide what to fix, whether to broaden internal use, and eventually whether to sell.
