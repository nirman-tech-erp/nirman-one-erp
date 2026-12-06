# PRD — Construction ERP (working title TBD)
**Phase 0 · Discovery · v0.3 — Phase 0 complete, all decisions locked · 08 Jul 2026**

## Problem
Small and mid-size construction companies run projects across spreadsheets, WhatsApp, and Tally. Job costing is reconstructed after the fact, material stock is invisible across sites, attendance and quality evidence live in photo galleries, and nobody can answer "what is this build costing per square foot?" until the project is over.

## Product thesis
One system where the five things a builder manages — Projects, Order/Purchase, Inventory/Stock, Accounts, Expense — share a single data model, so every purchase, stock movement, and expense rolls up live into per-project **cost per sqft** and per-line **cost per unit**. The per-project rollup table (validated in the Phase 0 prototype) is the hero feature.

## Market & customer *(decided)*
**India / South Asia first.** Target: contractors and builders, ~5–50 staff, 3–30 concurrent projects. Competitive set: NYGGS, Powerplay; real incumbent is spreadsheets + Tally + WhatsApp. Tax and billing conventions are **configurable per tenant** — the India regime (GST with HSN/SAC, TDS on contractor payments, RA bills + retention) ships first; the US regime (sales tax, AIA G702/G703, lien waivers) is a later expansion config, not v1 scope. INR with lakh/crore formatting, sqft units, English UI. Data residency: Indian region (AWS ap-south-1) — Phase 1 hosting ADR.

## Decisions locked
- **D1 — Accounting depth:** true double-entry ledger internally, powering GST invoices, RA bills, AR/AP. Not replacing Tally for statutory filing in v1 — Tally XML voucher export is the fast-follow bridge to the CA.
- **D2 — Go-to-market:** sales-assisted. Founder-led sales and assisted onboarding for the first 5–10 design partners; manual subscription invoicing now, self-serve signup + payment gateway (likely Razorpay) in Phase 7. Tenant-facing lead intake stays lightweight: capture inquiry → log site visit → convert to Project.
- **D2 confirmed unchanged (29 Jul 2026):** leads stay lightweight — capture → site visit → convert. Deal value, follow-up reminders and an activity log were offered and declined; revisit only as an explicit change to D2, not by increment.
- **D3 — Product shape:** contractor operations only. No unit-sales/booking portal, no broker or channel commissions in v1 — that is a real-estate sales product; revisit post-launch.
- **D4 — Offline scope** *(widened per v2 spec)*: offline entry + background sync for daily logs, clock-in/out, inspection capture, and expenses. Full offline-first app deferred.
- **Packaging** *(per v2 spec)*: one Next.js build shipped three ways — web, Capacitor iOS/Android (native camera + geolocation for clock-in and inspection photos), Windows desktop (Tauri vs Electron → Phase 1 ADR).

## Priority personas *(unchanged)*
Owner/Admin → Project Manager → Accountant → Site Supervisor. Deferred: Estimator; subcontractor and client portal views arrive Phase 6.

## MVP scope (v1)
- **Foundation:** multi-tenancy with Postgres RLS, resource-scoped RBAC, audit log; **ApprovalAction on every approvable** (expense, PO, invoice, RA bill) recording approver, timestamp, and reversals — no anonymous or silently-reversible approvals; per-tenant approval thresholds (amounts above the limit escalate to Owner).
- **Planning (Decision D5 — under Projects, not a sixth page):** task durations and finish-to-start dependencies with lag; forward-pass scheduling producing dates, float and the critical path; baseline freeze so slip is measurable; duration-weighted progress rollup; 1–12 week look-ahead showing owners, critical items and what is blocking each task; and **material forecast** — the schedule joined to BOQ quantities and the live stock ledger to produce "you need N units by this date, you hold M, order by D". Deliberately *not* a Primavera/MS Project clone: no resource levelling, no SS/FF/SF link types, no working-day calendars in v1 (Indian sites commonly run six or seven days). The forecast is the differentiator — standalone scheduling tools cannot compute it because they cannot see the godown.
- **Photo evidence (FR-PRJ-09, FR-PRJ-10):** a selfie is **required** to clock in — the mutation is rejected outright, never accepted in a "photo pending" state, matching the inspection-evidence rule. Clock-out photo stays optional: identity is established at clock-in, the exit is already time-stamped and geofenced, and a second selfie from a crew leaving together costs queue time for little gain. Separately, a task may carry `requiresPhoto`; when set, it cannot be marked complete without a photo of the finished work. Off by default — "call the vendor" has nothing worth photographing.
- **Projects:** list/detail, phases, tasks, milestones, daily logs (DPR); **worker clock-in/out** with selfie photo, geolocation, and geofence-check flag (supervisor-reviewable — no facial-recognition matching in v1); **inspection checklists** with pass/fail items and required photo evidence at milestones; lightweight lead intake; per-project rollup dashboard with ₹/sqft and ₹/unit headline metrics.
- **Order/Purchase:** vendor master (GSTIN/PAN), POs with line items, cost-per-unit per line, ₹/sqft rollup; **BOQ tie-back** where a BOQ exists, showing committed-vs-estimated.
- **Inventory/Stock:** item master with HSN, per-site ledger, stock-in via **MRN** against POs, stock-out via **Issue Slip**, low-stock alerts.
- **Accounts:** chart of accounts, double-entry ledger, AR/AP, GST invoicing (CGST/SGST/IGST split), RA bills with retention, TDS capture (194C), payments, manual bank reconciliation against imported statements.
- **Expense:** mobile capture with receipt photo, cost codes, threshold-based approval with full ApprovalAction trail.
- **Equipment log:** assign machines to projects, usage hours, maintenance due dates.
- **Documents:** attachments on projects, POs, expenses. **API conventions from day one:** `/api/v1`, idempotency keys on financial writes, cursor pagination, human-readable refs (`PO-2026-0001`, `MRN-2026-0001`, `RA-2026-0001`).

**Fast-follow (v1.x):** Tally XML export, e-invoicing (IRP) above the turnover mandate, GSTR-1 export, e-way bills for inter-site transfers, financial statements pack, multi-step approval chains, vendor/sub compliance vault.
**Explicitly out of v1:** multi-currency, payroll, automated bank feeds, predictive/AI scheduling or costing, unit-sales + brokers (D3), facial-recognition matching, equipment telematics, QuickBooks/Xero (US expansion).

## Non-functional commitments
TLS + encryption at rest; secrets in a manager, never in source; rate-limited auth; dependency and upload scanning in CI. Sub-300ms p95 reads, load-tested pre-launch; daily backups with a tested restore. Structured logs, error tracking, health checks. Privacy Policy + ToS before real signups; tenant data export and deletion path. **Clock-in photos and geolocation are personal data:** explicit consent at enrollment, retention limited to attendance-dispute needs, defined deletion window (DPDP).

## Success metrics (first 90 days)
Signup → first project with a PO in under 1 day; ≥60% of active projects showing live ₹/sqft; ≥3 field users logging daily per tenant; ≥70% of rostered workers clocking in via the app at pilot sites by week 4; median expense-to-approval under 24h.

## Risks
GST/TDS correctness (versioned tax rules, double-entry invariants, property tests). RA/retention math disputes. ₹/sqft only as good as area + PO discipline (required at onboarding). Offline sync conflicts (bounded by D4 scope). Geofence false flags at large sites — treat the flag as advisory with supervisor override, never auto-reject. Photo/geo privacy handling under DPDP.

## Status
**Phase 0 complete.** Market ✔ · Personas ✔ · D1–D5 ✔ · GTM ✔ · Product shape ✔ · Prototype validated as baseline ✔
**Next: Phase 1 — Architecture** (monorepo layout, full Prisma schema, ER diagram, API contract, ADRs for auth, multi-tenancy, hosting, and the desktop shell). Awaiting go.
