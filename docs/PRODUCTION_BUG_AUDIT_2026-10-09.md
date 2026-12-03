# Bladiq — Production Bug Audit

**Date:** 2026-10-09
**Input:** 9 open Sentry issues (BLADIQ-2 through BLADIQ-B) pasted by the user, correlated against the `phase-b-hardening` branch (commit `97d501f` and later).
**Purpose:** explain *why* the Sentry issues are happening, ranked by priority, with file:line evidence for every claim. This is a diagnosis, not a fix — no code was changed to produce this document.

---

## TL;DR

Two separate kinds of problems are compounding:

1. **The production Postgres database is not in sync with the migrations in this repo.** Two tables the code depends on don't exist in prod (`bookingAttachment`, `deviceFingerprint`), and one table has a row-level-security lock with no matching policy anywhere in the migration history (`consentLog`). This isn't a code bug — the code and the migrations are correct. Something is out of sync between what's committed and what's actually running in the production database.
2. **There is no evidence that Redis or a BullMQ worker exist anywhere near production.** The Railway account connected to this session hosts two unrelated projects (a "bootcamp-treinos" app and an n8n automation stack) — nothing for bladiq. Combined with the highest-volume Sentry issue being an `AggregateError` out of the BullMQ connection on every health check, the most likely explanation is that **booking confirmations, 24h reminders, cancellation emails, and team invitations are silently never sent** in production today. This is very plausibly the main thing behind "the software doesn't work," and it would not show up as a crash anywhere — just missing emails.

Both of these need to be confirmed against the actual production host (see "Open question" at the end) before anything gets fixed.

---

## Findings, by priority

### P0 — Blocking / silently breaks core functionality

#### 1. Production DB schema is behind the repo's migrations
**Sentry:** BLADIQ-6 (`GET /dashboard/agenda`, 3 events, 2wk), BLADIQ-B (`POST /onboarding`, 1 event, 1wk)
**Error:** `Invalid prisma.booking.findMany() invocation: The table public.bookingAttachment does not exist` / same for `public.deviceFingerprint`

Both models exist in `prisma/schema.prisma` (`bookingAttachment` → line 376, `deviceFingerprint` → line 600), and both have real migrations already committed to the repo:
- `prisma/migrations/20260801175655_add_device_fingerprint`
- `prisma/migrations/20260924130000_add_booking_attachment`

That means the code is correct and the migrations exist — they were simply **never run against the production database**. `deviceFingerprint`'s migration is from 2026-08-01 (over 2 months old); `bookingAttachment`'s is from 2026-09-24 (2 weeks old). Since the agenda page queries bookings with these relations, this breaks `/dashboard/agenda` (a core screen) and the onboarding flow's device-fingerprint check.

**Recommendation:** confirm whatever runs `prisma migrate deploy` against production actually ran recently, and run it now. Then add a CI/CD gate that fails the deploy if `prisma migrate status` shows pending migrations (the existing `.github/workflows/ci.yml` already has a migration-drift check against a throwaway Postgres container — it does not currently verify the real production database is caught up).

#### 2. `consentLog` RLS policy blocks all writes, with no corresponding migration
**Sentry:** BLADIQ-2 (`POST /`, 1 event, but the issue itself is 2 months old and still "ongoing")
**Error:** `new row violates row-level security policy for table "consentLog"`

`app/_actions/record-consent.ts:30` calls `db.consentLog.create(...)`. The code comment there is explicit: `consentLog` is deliberately a **platform-scope** table — no tenant, no session required, so the cookie-consent banner works pre-login on any subdomain.

Checked every RLS-related migration in the repo:
- `prisma/migrations/20260720120000_add_rls_policies/migration.sql` — the `tenant_tables` array (lines 55-70) does **not** include `consentLog`.
- No other migration (`20260722103200_add_quote_request_rls`, `20260730224142_add_messaging_coupon_wallet_rls`, `20260731170918_add_notification_log_rls`, `20260924130001_add_booking_attachment_rls`) touches `consentLog` either.

So nothing in the committed migration history ever runs `ALTER TABLE "consentLog" ENABLE ROW LEVEL SECURITY`. Yet production is returning exactly the Postgres error for RLS-enabled-with-no-matching-policy. That means the production table's RLS state was changed **outside of the migration history** — either a manual `ALTER TABLE` directly on the production database, or (common with some managed Postgres providers) RLS gets enabled by default on new tables at the platform level.

Net effect: every visitor's cookie-consent choice silently fails to log (the action is "best-effort" by design — the banner still disappears client-side — so no one has noticed, but there is currently **no consent audit trail being recorded at all**, which matters for LGPD compliance given the Brazil-market pivot this repo is mid-way through).

**Recommendation:** add an explicit migration that either disables RLS on `consentLog` (it has no tenant column to scope on) or adds a permissive `WITH CHECK (true)` insert policy, and apply it to production. Also worth auditing whether any other table has RLS enabled outside of what the migrations describe — this is the second piece of evidence (after finding #1) that production's actual schema state has drifted from what's in git.

#### 3. No evidence Redis/the BullMQ worker exist in production — likely root cause of "nothing works"
**Sentry:** BLADIQ-9 (`GET /api/internal/health`, **155 events in 2 weeks, "ongoing"** — by far the highest-volume issue), BLADIQ-A (`POST /`, Redis `maxRetriesPerRequest` exhausted)

`docs/DEPLOYMENT.md` describes web and worker as two separate long-running processes that must both be deployed, with the worker needing a persistent connection to Redis. But:
- The Railway account available in this session has **no bladiq services at all** — only `vivacious-sparkle` (an unrelated "bootcamp-treinos" app) and `rare-happiness` (an n8n + Redis + Postgres stack, also unrelated). The user confirmed directly: "ainda não passamos pra Railway."
- `vercel.json` exists in the repo (`{"buildCommand": "prisma generate && next build"}`), which is consistent with the web app being deployed to Vercel — a serverless platform that **cannot run the long-lived BullMQ worker process** described in `docs/DEPLOYMENT.md`.
- `lib/notifications.ts` already has proper `.on("error", ...)` handlers on every BullMQ `Queue` (added in the Sprint 9 hardening, per the code comments) specifically so a Redis outage logs to Sentry instead of crashing the process. That's exactly what BLADIQ-9 is: the queue erroring every time the health check (`app/api/internal/health/route.ts`) calls `bookingNotifications.getJobCounts(...)`, consistent with Redis being unreachable from wherever the web app actually runs.

If this reading is right, **every background job that depends on the worker — booking confirmation emails, 24h reminders, cancellation notices, team invitations, the stale-hold sweep, the MFA reminder sweep — is being enqueued into a Redis that either doesn't exist or nothing is consuming from.** This produces no visible crash; it just means customers never get their emails, which matches "the software doesn't work" far better than any single error page would.

**Recommendation (needs confirmation first, see below):** find out where bladiq is actually deployed today (Vercel? a different Railway account/workspace? something else?), and specifically confirm (a) a managed Redis the web app can reach, and (b) a long-running process actually executing `pnpm worker` against that same Redis. If neither exists, that is the single highest-impact fix available.

### P1 — Real but lower-impact / already partially mitigated

#### 4. `ETIMEDOUT` (Postgres) and Redis retry exhaustion — fix already shipped, residual signal
**Sentry:** BLADIQ-4 (`GET /dashboard/settings`, `connect ETIMEDOUT`), BLADIQ-A (`POST /`, `maxRetriesPerRequest`)

Both fixes are already committed, not pending:
- `lib/prisma.ts:31` — `new PrismaPg({ connectionString, max: 20, connectionTimeoutMillis: 10_000 })`
- `lib/rate-limit.ts:23-25` — `maxRetriesPerRequest: 1, connectTimeout: 10_000, retryStrategy: (times) => Math.min(times * 200, 5000)`

Both landed in commit `97d501f` ("fix(dashboard): remediate connection-timeout incident", Sprint 1). The low event count (2-3 events) suggests these are no longer hanging the process (the original incident) — they're failing fast and loud instead, which is the intended behavior. But they are still firing, which means there is intermittent real connectivity trouble reaching Postgres/Redis from production. This is more evidence for finding #3 than a separate bug: if the network path to the database/Redis is flaky or misconfigured, this is the symptom.

**Recommendation:** no code change needed here. Once the hosting question (see below) is resolved, check whether these timeouts correlate with cold starts, connection pool exhaustion, or an actual network path problem (e.g., database not in the same region as the deploy).

#### 5. Test fixture value found live in production: `acct_e2e_test_placeholder`
**Sentry:** BLADIQ-7 (`POST /t/[slug]`, real tenant storefront/checkout route)
**Error:** `The provided key 'sk_test_...' does not have access to account 'acct_e2e_test_placeholder'`

This exact string only exists in one place in the entire repo: `tests/e2e/global-setup.ts:50`, as the fallback value when the `E2E_STRIPE_CONNECT_ACCOUNT_ID` env var isn't set during E2E test setup. Seeing it fail on `POST /t/[slug]` — a real tenant storefront route, not a test — means a real `Organization` row in production has `stripeConnectAccountId` set to this placeholder. The most likely explanation is that the E2E setup script was run at some point against a database that was production (or later became production), writing this value into a real row.

**Recommendation:** treat this as a data-integrity incident, not a code bug — the code itself is fine. Query the production `Organization` table for `stripeConnectAccountId = 'acct_e2e_test_placeholder'` (and other `acct_e2e_%`/`%_placeholder` patterns while at it) and fix the affected tenant's Connect account id. Separately, make sure whatever runs `tests/e2e/global-setup.ts` can never point at a production `DATABASE_URL` (e.g., assert on a safety env var before seeding).

### P2 — Needs more data to confirm, likely downstream of the above

#### 6. Generic Server Component error on `/dashboard/settings` and invalid `organization.findUnique()` on `/dashboard`
**Sentry:** BLADIQ-5 (`/dashboard/settings`, "digest" error with details redacted in production build), BLADIQ-8 (`GET /dashboard`, `prisma.organization.findUnique()` invocation error, truncated)

Same pages, same 2-week window as findings #1 and #4. Next.js intentionally hides the real error message behind a `digest` in production builds, and the Sentry UI truncated the `organization.findUnique()` message in what the user pasted — both would need to be opened directly in Sentry to get the full stack trace. Given the timing and routes overlap, the most likely explanation is a cascade from the missing-table issue (#1) or a connection timeout (#4) rather than an independent third bug, but this is not confirmed.

**Recommendation:** open BLADIQ-5 and BLADIQ-8 directly in Sentry and paste the full stack trace / digest correlation if they're still occurring after fixing #1 and #3.

---

## Open question that changes the diagnosis

**Where does bladiq actually run in production right now?** This audit could not confirm it — the Railway account checked has no bladiq services. The docs (`docs/DEPLOYMENT.md`, `docs/LAUNCH-READINESS.md`) describe a Railway/Docker two-process target architecture, but `vercel.json` in the repo root suggests the web app, at least, may be running on Vercel instead. Given the Sentry data, the most actionable next step is:

1. Confirm the actual production host for the Next.js web app (Vercel dashboard, or another platform).
2. Confirm whether `pnpm worker` is running anywhere, against the same `REDIS_URL` the web app uses.
3. Confirm the production `DATABASE_URL`/`RUNTIME_DATABASE_URL` and run `prisma migrate status` against it directly to see the real gap (this audit inferred the gap from Sentry errors, not from querying the database directly).

Everything else in this report can be fixed without this answer; finding #3 (the biggest one) cannot be fixed without it.
