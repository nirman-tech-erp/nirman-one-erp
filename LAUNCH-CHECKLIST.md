# Launch checklist — what code alone cannot finish

Everything below needs a UI build, real infrastructure, accounts, or legal
review. This is Phases 6–7 minus what the backend already covers. Work through
it in Claude Code + with real services before the first paying tenant.

## Build (Claude Code)
- [~] CRM enrichment — **declined 29 Jul**, D2 stands. Do not add pipeline fields without reopening D2.
- [x] Clock-in selfie enforced server-side (FR-PRJ-09) — migration 0006
- [x] Work-completion photo on tasks, per-task `requiresPhoto` (FR-PRJ-10) — migration 0006
- [ ] Capacitor camera plugin: capture photo + geolocation in ONE native call, not two prompts
- [ ] Next.js web UI shell — five-page nav per the validated prototype; bind to the live endpoints (rollup, portfolio, stock ledger, approvals are all ready)
- [ ] Tenant onboarding UI, org settings screen (tax state code, approval threshold)
- [x] Planning UI: Gantt view, look-ahead board, material-forecast screen — built 29 Jul
- [ ] Planning UI polish: drag-to-reschedule, dependency lines drawn from the API graph (bars render, links not yet drawn)
- [ ] Phases/milestones CRUD routes + UI (tables migrated)
- [ ] Client portal pages using the CLIENT role + ProjectAccess scoping (already enforced server-side)
- [ ] Capacitor wrap (camera + geolocation plugins for clock-in/inspections) · Tauri Windows shell
- [ ] S3 presigned uploads (dev storage driver is stubbed) · PDF generation for invoices/RA bills
- [ ] Rollup/portfolio: same-client Promise.all → sequential awaits (pg@9 deprecation)
- [ ] Redis-backed rate limiting · TOTP MFA enrolment · Tally XML export (fast-follow)

## Infrastructure & ops
- [ ] Provision AWS ap-south-1: RDS Multi-AZ + PITR, S3, ECS Fargate, Secrets Manager (ADR-003)
- [ ] Vercel project, functions pinned to bom1 · GitHub Actions deploy job
- [ ] Load test (k6) against staging → NFR-PERF-01 sub-300ms p95 · fix hotspots
- [ ] Backup restore drill: restore RDS snapshot to a fresh instance, verify counts (NFR-REL-01)
- [ ] Sentry (or similar) on web + API · dashboards for latency, queue depth, error rate

## Legal & compliance (people, not code)
- [ ] Privacy Policy + Terms of Service reviewed by a lawyer and published (NFR-CMP-01)
- [ ] Worker consent flow for clock-in photos/geolocation + retention window config (NFR-CMP-03, DPDP)
- [ ] Tenant data export + deletion runbook tested (NFR-CMP-02)

## Distribution
- [ ] Windows code-signing certificate → signed Tauri installer
- [ ] Play Store / App Store accounts → Capacitor builds submitted (or APK direct for design partners)
