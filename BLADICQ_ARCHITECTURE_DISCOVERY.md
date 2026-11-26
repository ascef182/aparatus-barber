# Bladiq — Architecture Discovery & System Behavior Audit

**Scope of this report:** read-only inspection of `/Users/pam/Documents/bladiq/aparatus-barber` (the actual "Bladiq" codebase — product name per `PRODUCT.md`; repo/package name `fsw-aparatus` per `package.json:2`). No code, config, schema, or infrastructure was modified while producing this report.

**Note on the sibling directory:** `/Users/pam/Documents/bladiq/aparatus-barber-depbot` is **not a separate application** — its `.git` file is a pointer (`gitdir: /Users/pam/Documents/bladiq/aparatus-barber/.git/worktrees/aparatus-barber-depbot`) to a git **worktree** of this same repository. It shares the same history and was not audited separately.

Every claim below is either backed by a file:line citation or explicitly marked as not found / not verifiable from the repository. Findings are tagged throughout as:
- **✅ IMPLEMENTED** — evidence exists in code and the flow is complete.
- **🟡 PARTIAL** — some implementation exists but part of the flow is missing.
- **⚪ VISION** — mentioned in the product brief/docs but not demonstrably implemented.
- **❌ NOT FOUND** — actively searched for, not present.

---

## 1. Repository Structure

**Framework / runtime** (`package.json:1-99`):
- Next.js `16.3.6`, React `19.2.0`, TypeScript `^5`, Node `>=22.13` (`package.json:6-8,61,69,96`)
- Package manager: `pnpm@11.18.0` (`package.json:5`)
- Key dependencies: `better-auth 1.6.23`, `@prisma/client`/`prisma 6.18.0`, `stripe 22.1.0` + `@stripe/stripe-js`, `bullmq ^5.80.2`, `ioredis ^5.11.1`, `next-intl ^4.13.2`, `next-safe-action 8.0.11`, `resend ^6.17.2`, `@sentry/nextjs`/`@sentry/node ^10.65.0`, `pino ^10.3.1`, `zod 4.1.12`, `@date-fns/tz`, `@fingerprintjs/fingerprintjs`.

**Package manager / workspace structure**: `pnpm-workspace.yaml` declares `packages: ["."]` only. **This is not a multi-package monorepo** — pnpm workspace features are used solely for the `overrides`/`allowBuilds` dependency-pinning mechanism, not for multiple packages/apps.

**High-level tree (application-relevant parts only):**
```
aparatus-barber/
├── app/                         # Next.js App Router (single app)
│   ├── (marketing)/             # bladiq.com public pages: dpa, find/[city], impressum, privacy, terms
│   ├── (protected)/dashboard/   # owner/staff dashboard — agenda, billing, coupons, customers,
│   │                            #   messages, profile, services, settings, staff
│   ├── t/[slug]/                # tenant storefront + customer account ({slug}.bladiq.com)
│   ├── app/                     # customer discovery app (app.bladiq.com) — account, bookings, search
│   ├── superadmin/              # platform admin
│   ├── api/                     # 8 route.ts files (webhooks, auth, GDPR, media, health)
│   ├── _actions/                # 32 Server Actions ("use server")
│   ├── onboarding/, sign-in/, sign-up/, forgot-password/, reset-password/, accept-invitation/[id]/
│   └── _components/, _providers/, icons, robots.txt, sitemap.xml, llms.txt
├── lib/                         # core domain/infra logic (34 top-level files + subdirs)
│   ├── auth.ts, auth-client.ts, auth/permissions.ts     # Better Auth setup + RBAC
│   ├── db.ts, prisma.ts, tenant-context.ts, tenant-host.ts, authz.ts, safe-action.ts
│   ├── stripe.ts, notifications.ts, realtime.ts, dates.ts, ics.ts, rate-limit.ts, logger.ts, env.ts
│   ├── scheduling/              # availability.ts (slot computation)
│   ├── rules/, rules/policies/, rules/schemas/   # cancellation policy, tenant settings resolution
│   └── services/                # organization, booking, customer, member, location, conversation,
│                                 #   dashboard-context, notification-log, stripe-event, directory, ...
├── worker/index.ts              # standalone BullMQ worker process (separate from the web process)
├── prisma/schema.prisma         # 846 lines, 36 models; prisma/migrations/ — 31 migrations
├── generated/prisma/            # Prisma Client output (generated, custom output path)
├── proxy.ts                     # Next.js 16 middleware-equivalent — host-based tenant routing
├── i18n/, messages/{de,en,pt}.json   # next-intl locales
├── docs/                        # ARCHITECTURE.md, DEPLOYMENT.md, HANDOFF-2026-07-13.md,
│                                 #   LAUNCH-READINESS.md, ROADMAP-*.md, backup-restore.md,
│                                 #   data-retention-policy.md, legal/, marketing/ (GTM, not architecture), plans/
├── .agents/                     # Claude Code marketing skill packs — not application code
├── scripts/                     # check-runtime-env, env-doctor, dev-hosts, make-superadmin,
│                                 #   purge-retention, reset-dev-account, dev-create-test-subscription
├── tests/                       # vitest + Playwright e2e
├── Dockerfile, docker-compose.yml, vercel.json
├── SECURITY.md, README.md, PRODUCT.md
└── .github/workflows/{ci.yml, codeql.yml}, .github/dependabot.yml
```

`docs/ARCHITECTURE.md` (23 lines, quoted in full below) is the project's own internal architecture note and matches everything found independently in this audit.

**Monorepo/workspace**: No — single application, single deployable unit (plus the separate worker *process*, same codebase).

**Frontend/backend split**: There is no separate frontend or backend codebase — Next.js Server Components render the UI, Server Actions and API routes handle mutations/webhooks, all in the same process and repository.

**Database layer**: PostgreSQL via Prisma, accessed through a single scoped client (`lib/db.ts`) — see §6, §13.

**Middleware/proxy**: `proxy.ts` at repo root (Next.js 16 renamed `middleware.ts` to this convention) — see §3.

**Auth**: Better Auth — see §12.

**Background jobs**: BullMQ, separate `worker/index.ts` process — see §15.

**Webhooks**: Two Stripe webhook routes — see §10, §22.

**External integrations**: Stripe, Resend, Cloudinary, Sentry, Google OAuth, optional Better Stack (Logtail) — see §16.

---

## 2. Actual Application Architecture

**✅ Determination: one single Next.js application (monolith) + one separate long-running worker process.** Not multiple Next.js apps, not Next.js+NestJS, not microservices, not serverless functions beyond what Next.js/Vercel/Railway itself provides.

- **App Router, not Pages Router**: confirmed by `app/layout.tsx`, `app/page.tsx`, `app/manifest.ts`; no `pages/` directory exists anywhere in the repo.
- **Where frontend code runs**: Server Components render by default under `app/**`; Client Components are explicit (`"use client"`) for interactive pieces (forms, chat thread, search bar, etc.).
- **Where server-side code runs**: in-process inside the Next.js server — Server Components (data fetching), 32 Server Actions under `app/_actions/**` (the primary mutation/read path for dashboard and storefront), and 8 API route handlers under `app/api/**` reserved for things Server Actions can't do (Stripe/Better Auth webhooks needing raw bodies, file upload, GDPR async-style endpoints, health checks).
- **Where API requests are handled**: `app/api/**/route.ts` (8 files, full inventory in §22) plus Server Actions (not classic REST, but the same effective role for the dashboard/storefront/customer-app UIs).
- **Where database queries happen**: centralized behind `lib/db.ts` (a Prisma Client Extension) and the raw `lib/prisma.ts` client (for Better-Auth-managed and platform-global models). All query call sites live in `lib/services/*-service.ts`; Server Actions/Components call into that service layer rather than importing Prisma directly (with the few documented raw-client exceptions in §6).
- **Where authentication happens**: Better Auth (`lib/auth.ts`), backed by Postgres (via the raw Prisma client) and Redis (secondary storage), exposed via `app/api/auth/[...all]/route.ts`. Authorization is enforced in a layered `next-safe-action` client chain (`lib/safe-action.ts`), not in `proxy.ts`.
- **Where background processing happens**: `worker/index.ts`, a standalone Node process (`pnpm worker` → `tsx worker/index.ts`) started independently of the web server, consuming BullMQ queues backed by Redis. Same codebase, separate runtime process — confirmed by its own `Sentry.init` call and its own (smaller) `assertRuntimeEnv("worker")` schema (`lib/env.ts:78-91`), and by `docker-compose.yml`'s separate `web`/`worker` services.

There is **no separate backend service/repo** — the "backend" is Next.js Server Actions/API routes/Server Components running against Postgres and Redis in the same deployable image as the frontend.

---

## 3. Domain / Hostname Architecture

**✅ IMPLEMENTED — real, working host-based multi-tenancy**, not aspirational. There is **no `middleware.ts`** file; Next.js 16 renamed the convention to `proxy.ts` at the repo root, and that file is the actual routing/tenant-resolution layer (`proxy.ts`, 75 lines, full file reviewed).

**Actual request flow** (verified directly, `proxy.ts:35-69` + `lib/tenant-host.ts:58-67`):

```text
Request
  ↓
host = request.headers.get("host")          (raw Host header — see caveat below)
  ↓
slug = resolveTenantSlug(host)               (lib/tenant-host.ts)
  - host === root or www.root            → slug = null
  - host doesn't end with ".{root}"      → slug = null
  - label contains "." (nested subdomain)→ slug = null
  - label is "www"/"app"/"api"/"admin"   → slug = null (RESERVED_SUBDOMAINS)
  - otherwise                            → slug = label
  ↓
PWA asset paths (/icon, /apple-icon, /manifest.webmanifest, /icons/*) always pass through unchanged
  ↓
slug === null:
  ├─ pathname is /t or /t/*        → redirect to "/"  (tenant routes never reachable by path)
  ├─ host === "app.{root}"         → rewrite → /app{pathname}   (discovery app)
  └─ otherwise                     → pass through unchanged     (root-domain marketing/auth/onboarding)
  ↓
slug !== null:
  ├─ pathname starts with a RESERVED_PREFIX
  │   (/dashboard, /sign-in, /sign-up, /forgot-password,
  │    /reset-password, /accept-invitation, /onboarding)   → pass through unchanged
  └─ otherwise                                              → rewrite → /t/{slug}{pathname}
  ↓
x-pathname header injected (original pre-rewrite path, so Server Components can read it via headers())
  ↓
Route rendered
```

Diagrammatically, this **is** the "Host detection → determine app type → tenant resolution → route" shape the audit brief hypothesized, with one refinement: **tenant resolution happens before "owner vs customer vs business" branching**, and RBAC/session checks happen *downstream* in the safe-action layer (§12), not in the proxy.

**Domains actually handled**:
- `bladiq.com` (root) — marketing, sign-up/sign-in, onboarding (`app/(marketing)/**`, `app/sign-up`, `app/sign-in`, `app/onboarding`).
- `app.bladiq.com` — rewritten to `app/app/**`, the customer discovery/directory experience (`lib/tenant-host.ts:20-23`, `isDiscoveryAppHost`). This *is* `app.bladic.com` from the brief (naming: code and `.env.example` consistently use **`bladiq.com`**, not `bladic.com`; treat `bladic.com` in the original brief as the same intended root domain).
- `{slug}.bladiq.com` — dynamic tenant subdomains, rewritten to `app/t/[slug]/**`, e.g. `barbearia.bladiq.com` → `app/t/barbearia/**`. **This is implemented, not a placeholder** — confirmed by the wizard that creates `Organization.slug` (§5, §8) and the full rewrite chain above.

**Configuration**: `NEXT_PUBLIC_ROOT_DOMAIN` (default `"localhost:3000"`, `lib/tenant-host.ts:25-27`) defines the root domain; there are no `rewrites()`/`redirects()` in `next.config.ts` — all routing logic lives in `proxy.ts`.

**Documented gap (flagged, not fixed)**: `proxy.ts:37` reads the raw `Host` header directly; no `x-forwarded-host` handling exists anywhere in `app/` or `lib/` (verified by grep across both). The project's own `.env.example:12-16` and `README.md:66` acknowledge this: production must configure `TRUSTED_PROXY_IP_HEADER` and trust only a specific origin (Cloudflare `cf-connecting-ip` or Vercel `x-forwarded-for`) "before beta traffic," implying the Host-header trust boundary depends entirely on correct reverse-proxy configuration at the infrastructure layer, which cannot be verified from the repo.

---

## 4. Owner Journey

**Actual flow, traced end-to-end** (route/component/action/DB citations inline):

```text
Landing (bladiq.com, app/(marketing)/**)
  ↓
Sign up — app/sign-up/page.tsx + sign-up-form.tsx
  fields: name (optional), email (required), password (min 8 chars) — or Google OAuth
  ↓ (Better Auth session created)
Onboarding — app/onboarding/page.tsx
  - if already 1 org membership → redirect straight to {slug}.bladiq.com/dashboard
  - if >1 membership → redirect to /sign-in (edge case, not further explained in code)
  - legacy pay-first path (?session_id=) validates a claimable Stripe Checkout session — code
    comments describe this as effectively deprecated, kept only so an in-flight claim isn't broken
  - otherwise → renders OnboardingWizardForm
  ↓
Business creation — app/onboarding/onboarding-wizard-form.tsx (2-step client form)
  Step 1: name, category (9 BusinessCategory values), slug (auto-derived, editable,
          regex ^[a-z0-9]+(?:-[a-z0-9]+)*$, 3-40 chars, rejects reserved subdomains),
          addressLine1, postalCode, city
  Step 2: phone (optional), description (optional), Impressum fields
          (legalName, representedBy, contactEmail, country default "BR",
          registerCourt, registerNumber, vatId), mandatory DPA-acceptance checkbox
  ↓ submits FingerprintJS visitorId + form → createOrganization server action
Business configuration — app/_actions/create-organization.ts (authActionClient, 38-318)
  1. optional Stripe Checkout claim revalidation (legacy path)
  2. auth.api.createOrganization({ name, slug }) — Better Auth org plugin creates
     Organization + owner Member; slug uniqueness enforced by the DB @@unique constraint
  3. patch category onto the org (raw prisma.organization.update — category isn't
     part of Better Auth's create-org payload)
  4. record intended plan or backfill Stripe subscription metadata from a claim
  5. ensureMfaGracePeriod() — starts the 2FA grace period clock
  6. single db.$transaction inside runWithTenant(): create default Location,
     upsert TenantImpressum, write DPA_ACCEPTED audit log, record device
     fingerprint (fraud signal only, never blocks)
  7. on failure: logs ONBOARDING_FAILED (org/Stripe already exist, not rolled back;
     documented recovery path is "retry the wizard with the same slug")
  ↓ redirect
Dashboard — app/(protected)/dashboard/layout.tsx
  - resolves session + org + membership via getDashboardContext(headers) (host-based,
    lib/services/dashboard-context-service.ts:18-27, React cache()-memoized)
  - redirects to "/" if session/org/membership missing
  - enforces MFA grace period (redirect to /dashboard/settings?mfaRequired=1 once expired)
  - isSetupComplete() checks ≥1 StaffWorkingHours + ≥1 active Service + ≥1 StaffService link
    → shows a "complete your setup" banner, and once complete silently auto-lists the
    org in the public directory (autoListDirectory(), idempotent)
```

**Authentication requirement**: none for landing/sign-up; a valid Better Auth session for onboarding onward.
**Authorization requirement**: none until a `Member` row exists; from the dashboard onward, RBAC via `hasPermission(role, ...)` (§12).
**Relevant tables**: `User`, `Session`, `Account` (Better Auth), `Organization`, `Member`, `Location`, `TenantImpressum`, `AuditLog`, `DeviceFingerprint`.

**Data actually collected during onboarding** (no invented fields): business name, category, slug, address line 1, postal code, city, phone (optional), description (optional), and a full German-Impressum block (legal name, represented-by, contact email, country, register court/number, VAT id) plus a mandatory DPA-acceptance checkbox. No logo/branding upload, no service/staff/schedule setup happens during onboarding itself — those are configured afterward in the dashboard.

---

## 5. Business / Establishment Model

There is **no separate "Business" model** — `Organization` (schema.prisma:465-517) *is* the business/establishment, and it *is* the tenant (see §6).

| Field group | Fields (schema.prisma:465-517) |
|---|---|
| Identity | `id` (PK, String, set by Better Auth), `slug` (`@unique`, subdomain), `name`, `category` (`BusinessCategory` enum, default `OTHER`) |
| Billing/Stripe | `stripeCustomerId` (`@unique`), `stripeConnectAccountId` (`@unique`), `stripeSubscriptionId` (`@unique`), `subscriptionPlan`, `subscriptionStatus`, `subscriptionCurrentPeriodEnd`, `trialEndsAt`, `gracePeriodEndsAt` |
| Status | `status` (`OrgStatus`, default `TRIALING`) |
| Directory/public | `isListed`, `listedAt`, `directoryListingSetByOwner` (guards against auto-relisting after a manual opt-out), `coverImageUrl`, `logo` |
| Locale/currency | `timezone` (default `"America/Sao_Paulo"`), `defaultLocale` (default `"pt"`), `currency` (default `"BRL"`) |

**Relations** (all children reference `Organization` via `organizationId`, most via a composite `[id, organizationId]` FK — see §6): `Member`, `Invitation` (via Better Auth's org plugin), `Location` (branches), `Staff`, `StaffWorkingHours`, `StaffAbsence`, `ClosedPeriod`, `Service`, `ServiceImage`, `StaffService`, `Customer`, `Coupon`/`CouponService`/`CustomerCoupon`, `Booking`, `BookingAttachment`, `TenantSettings`, `AuditLog` (nullable org, platform events use `NULL`), `TenantImpressum` (1:1), `QuoteRequest`, `Conversation`/`Message`, `NotificationLog`.

**Public/private status**: `Organization.status` (`TRIALING`/`ACTIVE`/`SUSPENDED`/`CHURNED` — exact enum values per `OrgStatus`, schema.prisma) and `isListed` gate the public storefront (§8) and directory (§7) respectively.

**Subscription information**: `subscriptionPlan` (`STARTER`/`GROWTH`/`PRO`), `subscriptionStatus`, `subscriptionCurrentPeriodEnd`, `trialEndsAt` — synced exclusively from the Stripe billing webhook (§10).

**Conceptual ER diagram** (only relationships confirmed in the schema):

```text
User (Better Auth, global)
  │
  ▼ (Member: organizationId + userId, role string)
Organization  ─────────────────────────────── (the tenant / the business)
  │
  ├── Location (branch/address, timezone override)
  │     └── Staff (via [locationId, organizationId] composite FK)
  ├── Staff ── StaffWorkingHours, StaffAbsence
  ├── Service ── ServiceImage, StaffService (join: staff ⇄ service)
  ├── Customer ── CustomerCoupon
  ├── Coupon ── CouponService
  ├── Booking (Location + Staff + Service + Customer, all composite-scoped)
  │     └── BookingAttachment
  ├── ClosedPeriod (org- or location-wide)
  ├── TenantSettings (versioned, append-only JSON)
  ├── TenantImpressum (1:1, German legal disclosure)
  ├── QuoteRequest (non-calendar verticals: electrician/construction)
  ├── Conversation ── Message (customer ⇄ staff)
  ├── AuditLog, NotificationLog (append-only)
  └── Invitation (Better Auth org plugin)
```

---

## 6. Tenancy Model

**What identifies a tenant**: one `Organization` row (`slug` unique). Confirmed by `docs/ARCHITECTURE.md:9`: *"The host resolves the tenant. Client input never selects `organizationId`."*

**Tenant context resolution — traced end to end**:
1. **HTTP request** → `proxy.ts:37-38` reads `Host` header, `resolveTenantSlug()` extracts the slug (§3).
2. **Safe-action layer** (`lib/safe-action.ts`, 216 lines) — independently re-resolves the tenant from the host on every action call (`resolveTenantSlug((await headers()).get("host"))`), never trusting any client-supplied `organizationId`:
   - `publicTenantActionClient` (63-88): no session; resolves org by host; rejects `SUSPENDED`/`CHURNED`/trial-expired; rate-limits by IP+org. Used by the anonymous public booking wizard.
   - `tenantActionClient` (101-127): requires a session **and** an explicit `Member` row for the host-resolved org — documented as session-fixation/cross-subdomain-session-theft prevention (a valid session for org A cannot be replayed against org B's subdomain, because membership is re-checked against the *host-resolved* org every call, line 96-100 comment).
   - `staffActionClient(permission)` (141-162): adds RBAC (`hasPermission`) + MFA-grace-period + trial-expiry gates.
   - `staffWriteActionClient(permission)` (172-181): additionally blocks writes once `isFreeTrialExpired()`.
   - `customerActionClient` (192-202): resolves/creates the `Customer` row strictly from the session's own identity, never a client-supplied id.
   - `platformAdminActionClient` (208-215): requires `role === "superadmin"`, runs inside `runWithPlatformScope`.
3. **AsyncLocalStorage** (`lib/tenant-context.ts`): `runWithTenant(organizationId, fn)` / `runWithPlatformScope(fn)` store a `TenantContext = { kind: "tenant"; organizationId } | { kind: "platform" }`; `requireTenantId()` throws `MissingTenantContextError` outside a tenant context (fail-closed by construction). Set **exclusively** by the safe-action chain — never from request body/query params.
4. **Prisma Client Extension** (`lib/db.ts`, ~260 lines) — the actual enforcement point:
   - `TENANT_MODELS` (lines 19-41) is an explicit allowlist of 20 tenant-scoped models, with a code comment stating this list is a PR-review rule paired with `tests/tenant-isolation.test.ts`.
   - `db = prisma.$extends(...)` intercepts every operation on those models: no tenant/platform context → throws; platform context → sets `app.bypass_rls='on'` via `set_config` inside the same transaction; tenant context → injects `organizationId` into `where`/`data`/`create` (`scopeArgs()`, lines 91-132) and sets `app.tenant_id` in the same transaction.
   - `assertNoForeignOrgId()` (72-84, 105-106, 110-111, 118, 128) throws `CrossTenantWriteError` if a caller tries to write a record whose `organizationId` doesn't match the active tenant.
   - `runInTenantTransaction()` (204-258) provides the same guarantee inside multi-model interactive transactions via a `Proxy`, since Prisma's `tx` client doesn't support `$extends`.
5. **Postgres**: composite foreign keys — nearly every child model declares `@@unique([id, organizationId])` on itself, and its FKs to sibling models use `@relation(fields: [xId, organizationId], references: [id, organizationId])` instead of a plain `id`-only FK. This makes it **structurally impossible at the database level** to attach e.g. a `Staff` row from tenant A to a `Location` row from tenant B, independent of application code. Retrofitted by `prisma/migrations/20260801101000_tenant_relation_integrity/migration.sql`.
6. **Postgres Row-Level Security** — `prisma/migrations/20260720120000_add_rls_policies/migration.sql` creates a restricted `app_runtime` role and `ENABLE ROW LEVEL SECURITY` + a `tenant_isolation` policy (`current_setting('app.tenant_id', true)` / `app.bypass_rls`) on the tenant tables. **Documented, explicit caveat** (both in the migration and `lib/db.ts:144-147`): this is currently a **no-op in production** unless the app actually connects as `app_runtime` — `docs/DEPLOYMENT.md:18,22-28` and `SECURITY.md` describe this as the intended production setup (`RUNTIME_DATABASE_URL` uses `app_runtime`; `DATABASE_URL` — the owning role — is reserved for migrations only), but **whether this has actually been enacted in the live production database cannot be verified from the repository** — it depends on an out-of-repo manual step (`ALTER ROLE app_runtime WITH PASSWORD ...` on the hosted DB, per `docs/DEPLOYMENT.md:22-26`).

**Areas where tenant isolation is not structurally enforced (flagged, not fixed)**:
- `Member`, `Invitation`, `User`, `Session`, `Account`, `Verification`, `TwoFactor` are managed via the **raw** `prisma` client (Better Auth's own tables), not `db` — by design (`lib/db.ts:14-17` comment: *"Organization é o próprio limite do tenant — model global, client cru"*), but this means **any new code that imports `prisma` directly instead of `db` bypasses tenant scoping entirely** with no automatic guard.
- `lib/services/member-service.ts` — all `Member`/`Invitation` queries take an explicit `organizationId` parameter from the caller; since these models are excluded from `TENANT_MODELS` by design, there is **no automatic enforcement** here — correctness depends on every call site passing the right `organizationId` (a manually-audited invariant, not a structurally-enforced one).
- `lib/db.ts:149-151` self-documents this limitation: raw `$queryRaw`/`$executeRaw` calls outside `lib/db.ts` bypass both the Prisma-extension and (if not on `app_runtime`) the RLS layer — "forbidden outside the service layer by ESLint and review," i.e. a **convention, not a runtime guard**. Only one such call exists outside `lib/db.ts`: `lib/services/health-service.ts` (`SELECT 1` liveness probe — harmless).
- `DeviceFingerprint` is intentionally global/cross-tenant (fraud detection across orgs, schema.prisma comment) — a documented exception, not a gap.

**Overall assessment**: this is an unusually well-instrumented tenancy design — three independent layers (application middleware, Prisma extension, DB composite FKs), with RLS as a fourth layer that is prepared but whose production enforcement status cannot be confirmed from the repo alone.

---

## 7. Customer Application

The audit brief's `app.bladic.com` corresponds in code to **`app.bladiq.com`**, rewritten to `app/app/**` (§3).

| Feature | Status | Evidence |
|---|---|---|
| Registration/auth | ✅ IMPLEMENTED | `app/app/account/sign-in/`, same Better Auth session as elsewhere (cross-subdomain cookies) |
| Customer profile | ✅ IMPLEMENTED | `app/app/account/page.tsx`, `account-actions.tsx`, `app/_actions/update-profile.ts` |
| Business discovery / search | ✅ IMPLEMENTED | `app/app/page.tsx` — real server-rendered search (`searchBusinesses`/`listFeaturedBusinesses`, `lib/services/directory-service.ts:33-97`), free-text query matches business name or city (`contains`, case-insensitive) |
| Categories | ✅ IMPLEMENTED | `CATEGORY_VALUES` chips (`app/app/category-pills.tsx`), filters by `Organization.category` |
| Location-based discovery | 🟡 PARTIAL | City-string matching only (`Location.city` equality/contains) — **no lat/lng, no distance ranking, no geolocation API** anywhere in the repo (confirmed by grep; `next.config.ts:62` even sets `Permissions-Policy: geolocation=()`, explicitly disabling browser geolocation) |
| Recommendations | 🟡 PARTIAL | `listFeaturedBusinesses()` orders by `organization.listedAt desc` — code comment explicitly calls this *"not a real popularity metric, just a reasonable proxy until one exists"* (`lib/services/directory-service.ts:44-47`); no personalization/ranking algorithm |
| City landing pages (SEO) | ✅ IMPLEMENTED | `app/(marketing)/find/page.tsx`, `app/(marketing)/find/[city]/page.tsx` — indexable, cross-tenant, uses `listBusinessesByCity`/`listDirectoryCities` |
| Business listing (public storefront) | ✅ IMPLEMENTED | `app/t/[slug]/page.tsx` — see §8 |
| Booking | ✅ IMPLEMENTED | Full booking wizard, availability, checkout — see §9 |
| Communication | ✅ IMPLEMENTED | In-app polling chat (8s interval) — see §11 |
| Payments | ✅ IMPLEMENTED | Stripe Connect checkout on the tenant's connected account — see §10 |
| Booking history | ✅ IMPLEMENTED | `app/app/bookings/page.tsx`, `app/_actions/list-my-bookings.ts` |
| Favorites | ❌ NOT FOUND | No `Favorite`/`SavedBusiness` model in schema, no favorites UI found. `LastVisitedCard` (`app/app/last-visited-card.tsx`) is a **client-side `localStorage` convenience**, not a persisted favorites feature |
| Notifications (push) | ❌ NOT FOUND | No service worker, no web-push, no push code anywhere in `app/`, `lib/`, `public/` |
| Notifications (email) | ✅ IMPLEMENTED | Booking confirmation/reminder/cancellation emails — see §11 |
| Geolocation | ❌ NOT FOUND | See above |

**Rendering**: `app/app/page.tsx` is a genuine async Server Component doing a real DB query per request (not a redirect stub, per its own doc-comment) — not statically generated (reads `searchParams` per request).

---

## 8. Business Public Page

`barbearia.bladiq.com` (i.e. `{slug}.bladiq.com`) **is implemented**, not a placeholder concept.

- **Wildcard subdomains**: ✅ implemented via `proxy.ts` (§3) — any hostname `{slug}.{NEXT_PUBLIC_ROOT_DOMAIN}` where `{slug}` isn't reserved is treated as a tenant. Actual DNS wildcard provisioning is an infrastructure concern outside the repo (see §18).
- **Slug generation**: client-side `slugify()` (`app/onboarding/onboarding-wizard-form.tsx:38-44`) derives a URL-safe slug from the business name as the user types; the field remains user-editable before submission.
- **Slug uniqueness**: enforced at the database level (`Organization.slug @unique`, schema.prisma:468) via Better Auth's `auth.api.createOrganization()` call; a duplicate throws and is surfaced as a form error. Reserved names (`www`, `app`, `api`, `admin`) are blocked both client-side (Zod `.refine`) and at host-resolution time.
- **Business resolution**: `app/t/[slug]/page.tsx` calls `getOrganizationBySlug(slug)` (`lib/services/organization-service.ts`, raw Prisma client since `Organization` is the tenant boundary itself). Returns `notFound()` for missing/`CHURNED` orgs, a "suspended" placeholder for `SUSPENDED`, and a "trial expired" placeholder if `isFreeTrialExpired()`.
- **Rendering**: **server-rendered per request (SSR)**, not statically generated/ISR'd — the page reads `headers()` (for `auth.api.getSession`) on every request, which forces dynamic rendering. Own doc-comment (lines 53-57) explicitly labels this a "Phase 1 placeholder white-label landing," reachable only via the proxy rewrite (never directly at `/t/{slug}` — enforced by `proxy.ts`'s `/t`→`/` redirect for non-tenant hosts, not by the page itself).
- **Database queries**: yes, inside `runWithTenant(organization.id, ...)` — active `Service`s, active `Staff`, whether any `Location.countryCode === "DE"` (gates the Impressum block), the `TenantImpressum` record, and the oldest `Location`'s public fields (phone, description, address, city, country).
- **Exposed data**: organization name, cover image, category, locale, service list (name/duration/price/currency/image), staff list (name + services performed), location contact info, JSON-LD structured data, SEO metadata (canonical URL, OpenGraph/Twitter tags).
- **Booking from this page**: renders the booking wizard for calendar-based categories, or a `QuoteRequestForm` for quote-based categories (`ELECTRICIAN`/`CONSTRUCTION`, per `lib/business-category.ts`).

---

## 9. Booking Engine

```text
Customer                                              (public wizard / logged-in account / dashboard manual entry)
  ↓
Business → Service → Professional (optional filter) → Availability
  ↓ getAvailableSlots()  (lib/scheduling/availability.ts)
```

**Availability calculation** (`lib/scheduling/availability.ts`): requires tenant context; loads the org (for `timezone`), resolved tenant rules (`lib/services/settings-service.ts` — `minLeadTimeMinutes`, `maxAdvanceDays`, `slotGranularityMinutes`), and the target `Service`. Computes a UTC day window from the tenant's IANA timezone using `@date-fns/tz`'s `TZDate` (the single documented conversion boundary — `lib/dates.ts` header comment explicitly forbids `new Date(string)`/`setHours` for tenant times anywhere else). For each eligible staff member (via `StaffService`), intersects `StaffWorkingHours` (by weekday + validity window) minus `StaffAbsence`/`ClosedPeriod` overlaps minus active `Booking`s (`PENDING_PAYMENT`/`PENDING`/`CONFIRMED`, excluding expired holds), generating slots at `slotGranularityMinutes` steps that fit `bufferBefore + duration + bufferAfter`, bounded by `minLeadTimeMinutes`/`maxAdvanceDays`. **This single function is reused by the public wizard, the dashboard, and the server-side revalidation inside booking creation** — one source of truth for slot logic.

**Booking creation** — `createBooking()` (`lib/services/booking-service.ts:68-193`), invoked from `create-public-booking.ts`, `create-customer-booking.ts`, `create-manual-booking.ts` (dashboard):
1. Loads Service/Staff/rules; validates active status and location match.
2. Confirms a `StaffService` link exists.
3. **Re-validates the slot server-side** by re-running `getAvailableSlots()` — explicitly documented as defense-in-depth UX, *not* the real race guard (comment lines 111-115).
4. Determines payment mode (per-service override or tenant default) and whether online payment is required (`requiresOnlinePayment = source !== DASHBOARD && paymentMode !== ON_SITE`).
5. Resolves/creates the `Customer` (logged-in user or guest).
6. Validates/discounts a coupon server-side if provided.
7. Inserts the `Booking` with `status = requiresOnlinePayment ? PENDING_PAYMENT : CONFIRMED`, `expiresAt = now + 30min` for holds.
8. **Double-booking prevention is a Postgres exclusion constraint**, not application locking:
   ```sql
   CREATE EXTENSION IF NOT EXISTS btree_gist;
   ALTER TABLE "booking" ADD CONSTRAINT booking_no_overlap
     EXCLUDE USING gist ("staffId" WITH =, tstzrange("startAt","endAt") WITH &&)
     WHERE ("status" IN ('PENDING_PAYMENT','PENDING','CONFIRMED'));
   ```
   (`prisma/migrations/20260713100000_scheduling_core/migration.sql`). `createBooking()` catches the Postgres exclusion-violation error (pattern-matched on the error text) and surfaces a friendly "this time is no longer available" message (`booking-service.ts:162-171`). `Staff.allowOverbooking` exists as a schema field but per a migration-file comment is modeled for a post-MVP "chairs" concept — **not currently wired into any exemption logic found**.
9. On success (no payment required), enqueues confirmation + reminder (T-24h) notifications via BullMQ.
10. Writes a `BOOKING_CREATED` audit log entry; best-effort revalidates dashboard cache paths.

**Payment confirmation**: `confirmBookingFromCheckoutSession()` (runs under `runWithPlatformScope`, since webhooks have no tenant context) does a **guarded `updateMany`** keyed on `(id, stripeCheckoutSessionId, status = PENDING_PAYMENT)` to atomically flip to `CONFIRMED`, defending against webhook replay/races. `expireStaleHolds()` is a 60-second BullMQ repeatable sweep that cancels `PENDING_PAYMENT` bookings whose hold expired without ever receiving a webhook (backstop for lost/delayed Stripe events).

**Status lifecycle**: `PENDING_PAYMENT → CONFIRMED → COMPLETED`, or `→ CANCELLED`/`→ NO_SHOW`. The enum also defines `PENDING`, but **no code path was found that sets it** — flagged as an apparently unused/legacy status, not confirmed either way.

**Staff-side transitions** (`app/_actions/dashboard-operations.ts`): `completeBooking` → `COMPLETED`; `markBookingNoShow` → `NO_SHOW` + atomically increments `Customer.noShowCount`; `recordOnSitePayment` → increments `paymentReceivedInCents`. All go through `assertOperationalAccess()`, which re-checks status and enforces "own bookings only" for the `professional` role via `assertOwnBookingAccess` (`lib/authz.ts`).

**Cancellation**: policy is a pure function `checkCancellation(booking, rules, now)` (`lib/rules/policies/cancellation.ts`) — free until `rules.cancellation.freeUntilHoursBefore` hours before start, otherwise a `PERCENT` or `FIXED` fee capped at the payable amount. Enforced via `cancelBooking()` (internal primitive, assumes pre-authorized caller) and `cancelBookingForCustomer()` (re-validates ownership via `assertOwned`, explicit doc-comment warning against calling the internal primitive directly to avoid reintroducing IDOR — see `idor-protection` pattern applied here).

**Rescheduling: ❌ NOT FOUND.** No `reschedule` code anywhere in `app/` or `lib/` — the only way to change a booking's time is cancel + create a new one.

**Reminders**: ✅ implemented — BullMQ delayed job at `startAt - 24h` (floored at 0), sent by the worker via Resend, only for `CONFIRMED` bookings.

**Timezone handling**: centralized in `lib/dates.ts` (`@date-fns/tz` `TZDate`); all persisted timestamps are `@db.Timestamptz`; `Organization.timezone` (default `America/Sao_Paulo`) with optional per-`Location` override drives all display/slot math.

**Transactions**: multi-model booking-adjacent writes (e.g. no-show + customer counter update) use `db.$transaction`; cross-tenant-safe multi-model writes use the custom `runInTenantTransaction()` wrapper (§6).

---

## 10. Payments

**✅ IMPLEMENTED overall**, provider: **Stripe only** — no Mercado Pago, PayPal, or other provider found anywhere in `lib/`/`app/`/`package.json`.

**Two separate, correctly-separated Stripe integrations**:

| | SaaS billing (subscription) | Marketplace (booking payment) |
|---|---|---|
| Purpose | Tenant pays Bladiq monthly | Customer pays the tenant for a booking |
| Entry point | `lib/stripe.ts:23` `createTaxAwareSubscriptionCheckout`, `app/_actions/create-subscription-checkout.ts`, `create-billing-portal.ts` | `app/_actions/create-booking-payment-checkout.ts`, `create-connect-onboarding.ts` |
| Checkout mode | `mode: "subscription"`, with `automatic_tax`/`tax_id_collection` (graceful fallback if the account's country doesn't support Stripe Tax) | `mode: "payment"`, **direct charge** on the connected account (`{ stripeAccount: organization.stripeConnectAccountId }`) with `application_fee_amount` — platform fee hardcoded at `PLATFORM_FEE_RATE = 0.024` (2.4%) |
| Webhook | `app/api/stripe/billing/webhook/route.ts` | `app/api/stripe/connect/webhook/route.ts` |

**Webhook handling** — both routes verify the Stripe signature on the raw body (`stripe.webhooks.constructEvent`) and use an idempotency ledger (`lib/services/stripe-event-service.ts` — `StripeEvent` model, `claimStripeEvent`/`markStripeEventProcessed`/`markStripeEventFailed`, `"processed"`/`"in_progress"` states) to dedupe concurrent/retried delivery:
- **Connect webhook**: `checkout.session.completed` (confirms booking, schedules notifications), `checkout.session.expired`/`payment_intent.payment_failed`→no-op-documented / `async_payment_failed` (cancels the pending booking), `charge.refund.updated` (applies refund state), `account.updated` (syncs `chargesEnabled`/`payoutsEnabled`).
- **Billing webhook**: `customer.subscription.created/updated/deleted` → maps to `ACTIVE`/`TRIALING`/`PAST_DUE`/`CANCELED`, with a 7-day grace period for `PAST_DUE`.

**Deposits / partial payments**: ✅ IMPLEMENTED. `PaymentMode` enum (`ON_SITE`/`DEPOSIT`/`FULL_PREPAYMENT`, schema.prisma), `Service.depositInCents`/`depositPercent` (owner-configurable per service), `booking-service.ts` computes the online-payment amount as `finalPriceInCents * depositPercent / 100` when mode is `DEPOSIT`; checkout charges this precomputed amount, not the full price.

**Refunds**: 🟡 PARTIAL. `applyRefundToBooking()` correctly syncs `REFUNDED`/`PARTIALLY_REFUNDED` state and writes an audit entry when Stripe sends `charge.refund.updated` — but **no code path calls `stripe.refunds.create`** anywhere (verified by grep). There is no in-app "issue a refund" button/action; refunds must be initiated manually in the Stripe Dashboard, and the app only reflects the resulting state.

**Cancellation fees**: computed by the cancellation policy (§9) and stored on `Booking.cancellationFeeInCents` — charged as part of the already-collected deposit/prepayment logic, not a separate charge flow.

**Revenue reporting**: `lib/services/dashboard-metrics-service.ts` and `customer-service.ts` compute net revenue as `paymentReceivedInCents - refundedAmountInCents`.

**Not implemented**: standalone refund-issuance UI, any payment provider other than Stripe, split/multi-party payouts beyond the single connected-account model.

---

## 11. Communication

| Channel | Status | Evidence |
|---|---|---|
| Transactional email | ✅ IMPLEMENTED | Resend (`resend ^6.17.2`). Branded HTML template (`lib/email-template.ts`), i18n via `lib/email-translations.ts` |
| Auth emails (reset/verify) | ✅ IMPLEMENTED | `lib/auth.ts` — sent **inline/synchronously** (user is waiting on-screen), not queued |
| Booking confirmation/reminder/cancellation emails | ✅ IMPLEMENTED | Queued via BullMQ, sent by `worker/index.ts`; confirmation attaches a `.ics` file (`lib/ics.ts`) |
| Team invitation emails | ✅ IMPLEMENTED | `invitation-notifications` queue |
| Quote-request owner notification | ✅ IMPLEMENTED | `quote-request-notifications` queue |
| MFA grace-period reminder | ✅ IMPLEMENTED | Hourly repeatable BullMQ job |
| Delivery audit trail | ✅ IMPLEMENTED | `NotificationLog` model — records `ACCEPTED`/`FAILED` for every send attempt, explicitly to catch silent Resend failures (e.g. unverified sender domain) that would otherwise look like a "completed" job with no email actually delivered |
| In-app chat (customer ↔ staff) | ✅ IMPLEMENTED | `app/_actions/send-message.ts` (rate-limited 30 msgs/10 min), `reply-to-message.ts`, `lib/services/conversation-service.ts`; UI at `app/_components/chat/chat-thread.tsx` |
| Chat transport | 🟡 PARTIAL | **Polling, not real-time** — `lib/realtime.ts` sets `POLL_INTERVAL_MS.messages = 8_000` (React Query polling every 8s); no WebSocket/SSE/push |
| WhatsApp | ❌ NOT FOUND | Zero integration references; the only "WhatsApp" string hit is a UI-styling code comment analogy, not a real integration |
| SMS | ❌ NOT FOUND | No Twilio or other SMS provider anywhere |
| Push notifications | ❌ NOT FOUND | No service worker / web-push code found |

---

## 12. Authentication and Authorization

**Provider/library**: **Better Auth** `1.6.23` (`lib/auth.ts`, 189 lines) — not NextAuth/Clerk/Lucia.

- **Session mechanism**: cookie-based sessions, `expiresIn: 60*60*24*30` (30 days), `updateAge: 60*60*24`; sessions persisted in Postgres via the Prisma adapter (raw client), with Redis (`authSecondaryStorage`, `lib/rate-limit.ts:47-56`) as secondary storage so sessions/rate-limits stay consistent across horizontally-scaled web instances.
- **Cookies**: `advanced.crossSubDomainCookies.enabled: true` — required for a session minted on the root domain to be valid on `{slug}.bladiq.com`.
- **CSRF/origin**: `trustedOrigins: [root, *.root]`.
- **OAuth**: Google (`socialProviders.google`, `lib/auth.ts:139-144`). No other social providers.
- **Password login**: yes, email+password, min 8 chars (sign-up form validation).
- **JWT/refresh tokens**: not used explicitly — Better Auth's own session-cookie mechanism is the sole session strategy found; no separate JWT issuance/refresh-token code was found.
- **2FA/MFA**: `twoFactor({ allowPasswordless: true })` plugin — TOTP + backup codes. `allowPasswordless` accommodates Google-only accounts with no password credential.
- **HTTP handler**: `app/api/auth/[...all]/route.ts` (Better Auth's catch-all `GET`/`POST`). Client SDK: `lib/auth-client.ts`.

**RBAC** (`lib/auth/permissions.ts`, 87 lines): custom access-control statements for `booking`, `service`, `staff`, `location`, `customer`, `settings`, `billing`, `messages`. Four roles: `owner` (everything incl. billing/org deletion), `manager` (everything except billing-manage/org-deletion), `professional` (`read_own`/`update`/`cancel` on bookings only), `receptionist` (bookings/customers, no settings/billing/staff). The `_own` restriction on `professional` is **not expressible in the RBAC statement itself** and is enforced manually via `lib/authz.ts:assertOwnBookingAccess()`.

**Superadmin**: separate `admin` plugin (`roles: { superadmin, user }`), `User.role` field, built-in impersonation support. Gate: `app/superadmin/layout.tsx` calls `requireSuperadmin()` and **hard-blocks the UI** (no grace period) if 2FA isn't enabled — stricter than the 7-day grace period given to tenant owners.

**Distinct authorization paths, clearly separated by design**:
- **OWNER/STAFF AUTHORIZATION**: `tenantActionClient` → `staffActionClient(permission)` → `staffWriteActionClient(permission)` (§6) — session + host-resolved org + membership + RBAC + MFA-grace + trial-expiry checks, in that order.
- **CUSTOMER AUTHORIZATION**: `customerActionClient` — session + host-resolved org, but *no* RBAC; resolves the `Customer` row strictly from the session's own identity.
- **PUBLIC BUSINESS ACCESS**: `publicTenantActionClient` — no session required, host-resolved org only, rate-limited by IP+org, blocks suspended/churned/trial-expired orgs.
- **ADMIN ACCESS**: `platformAdminActionClient` — `role === "superadmin"` only, runs in `runWithPlatformScope`.

**Where authorization decisions occur**: exclusively in the `lib/safe-action.ts` client hierarchy (backend), **not** in `proxy.ts` (which does only host→path rewriting, no auth). The dashboard layout (`app/(protected)/dashboard/layout.tsx`) independently re-checks session/org/membership and MFA status for UI purposes, but its own code comments call this "cosmetic" — the safe-action layer is the actual enforcement point, since a direct Server Action/POST call would otherwise bypass a UI-only redirect.

**Ownership scoping beyond RBAC**: `lib/authz.ts` — `assertOwned()` (generic ownership assertion, deliberately returns the same error whether a record doesn't exist or belongs to someone else, to avoid confirming existence of another tenant's/user's data) and `assertOwnBookingAccess()`.

---

## 13. Database

- **Provider**: PostgreSQL (`schema.prisma:13-16`, `provider = "postgresql"`). Exact server version not discoverable from the repo (no version pin found beyond `postgres:16-alpine` used in CI/dev Docker images — `docker-compose.yml`, `.github/workflows/ci.yml`).
- **Prisma version**: `6.18.0`, pinned exactly (`package.json:39-40,67`; also `@prisma/adapter-pg ^6.19.0`). Custom Client output path `generated/prisma` (schema.prisma:7-11).
- **Connection strategy**: two distinct connection strings by role — `DATABASE_URL` (owning role, DDL/migrations only, never used by the running app) and `RUNTIME_DATABASE_URL` (restricted `app_runtime` role, subject to RLS, used by web + worker) — `lib/env.ts:26-32`, `docs/DEPLOYMENT.md:17-18`.
- **Pooling**: no explicit connection-pooling library (e.g. PgBouncer config) found in the repo; `pg ^8.16.3` and `@prisma/adapter-pg` are dependencies, consistent with Prisma's driver-adapter model, but actual production pooling/PgBouncer setup is an infrastructure concern not verifiable here.
- **Migrations**: 31 migrations under `prisma/migrations/`, applied via `pnpm release:migrate` (`prisma migrate deploy`) as an explicit release step — **deliberately not run by `next build`** (README.md:66). CI runs a migration-drift check (`prisma migrate diff --from-migrations ... --to-schema-datamodel ... --exit-code`) against a shadow database.
- **Important indexes/constraints** (see also §5, §6): `Organization.slug @unique`; `Booking` has `@@index([organizationId,startAt])`, `@@index([staffId,startAt])`, `@@index([customerId,startAt])`, `@@index([organizationId,status])`, plus the `booking_no_overlap` GiST exclusion constraint; `Member @@unique([organizationId,userId])`; `Customer @@unique([organizationId,userId])`, `@@unique([id,organizationId])`; nearly every child model has `@@unique([id,organizationId])` to support composite FKs.
- **Cascading behavior**: not exhaustively enumerated here — the dominant relational pattern (composite tenant-scoped FKs) is documented in §6; a full per-model `onDelete` audit was out of scope for this pass and would require a dedicated review of `prisma/schema.prisma`'s `@relation` attributes.
- **Transactions**: `db.$transaction` used for atomic multi-model tenant writes; `runInTenantTransaction()` (`lib/db.ts:204-258`) is the tenant-scoped equivalent using a `Proxy` (since Prisma's interactive `tx` client doesn't support `$extends`); guarded `updateMany` (not full transactions) used for webhook-driven state flips to defend against replay (§9, §10).
- **Tenant isolation, booking uniqueness, slug uniqueness, availability, payments**: all covered in detail in §6, §8, §9, §10 respectively.

---

## 14. Redis

**✅ IMPLEMENTED — multiple distinct uses**, client `ioredis ^5.11.1` (no `@upstash/redis`).

1. **Rate limiting** (`lib/rate-limit.ts:24-30,91-102`) — atomic `INCR`+`EXPIRE` fixed-window limiter. Explicitly **fail-closed**: the code comment states that without Redis, login/reset attempts are rejected, not allowed unlimited.
2. **Better Auth secondary storage** (`lib/rate-limit.ts:47-56`) — session/rate-limit backing store so behavior is consistent across horizontally-scaled web instances.
3. **BullMQ backend** — `lib/notifications.ts:15`, `worker/index.ts:38` both create `{ url: process.env.REDIS_URL }` connections for the 5 queues (§15).
4. **Health check** — `app/api/internal/health/route.ts` opens a short-lived Redis connection, pings it, reports latency, disconnects (read directly, confirmed above).

**Failure behavior**: both the rate-limit client and the BullMQ connections attach an `error` event listener that logs (and reports to Sentry for the BullMQ connections) instead of letting an unhandled `error` event crash the Node process — explicit code comments state this was a deliberate fix (Node's `EventEmitter` crashes the process on an unhandled `error` event otherwise). Net effect: **Redis being down fails closed for auth/rate-limiting** (requests rejected) and **degrades the worker/notifications** (jobs can't be enqueued/processed) rather than crashing the whole app. `docs/DEPLOYMENT.md:19` instructs configuring the Redis provider with `noeviction` (protects queued jobs from being evicted under memory pressure).

---

## 15. Background Jobs

**✅ IMPLEMENTED — BullMQ, running as a separate long-running process**, not Vercel Cron hitting API routes, not embedded in Next.js request handling.

- **Entrypoint**: `worker/index.ts` (288 lines), started via `pnpm worker` → `tsx worker/index.ts`; its own `Sentry.init` and its own smaller `assertRuntimeEnv("worker")` schema (DB, Redis, Resend, email, logging, Sentry — no Stripe/Google/Cloudinary required for the worker).
- **Queue tech**: BullMQ `^5.80.2`. No `node-cron`, no Vercel Cron config in `vercel.json` (which contains only a `buildCommand`).
- **Workers**:
  | Queue | Concurrency | Purpose |
  |---|---|---|
  | `booking-notifications` | 10 | Sends confirmation/cancellation/reminder/expired booking emails |
  | `booking-maintenance` | 1, repeatable every 60s | `expireStaleHolds()` — sweeps PENDING_PAYMENT bookings whose hold expired without a webhook |
  | `invitation-notifications` | — | Team-invite emails |
  | `quote-request-notifications` | — | Notifies owner of a new quote request |
  | `mfa-reminder-maintenance` | 1, repeatable hourly | Emails owners nearing MFA grace-period expiry |
- **Producers**: `lib/notifications.ts`, called from web request handlers (e.g. the Stripe Connect webhook enqueues confirmation/reminder) and from inside the worker itself (the maintenance sweep enqueues "expired" notifications).
- **Execution environment**: documented as intentionally stateless, meant to scale horizontally on Railway (`docs/HANDOFF-2026-07-13.md:87`). The single `Dockerfile` builds one image capable of running either `pnpm start` (web) or `pnpm worker` via a different `CMD`/`command` override — matching Railway's "one image, multiple services" pattern, and mirrored by `docker-compose.yml`'s separate `web`/`worker` services for local dev.

---

## 16. External Services

| Service | Purpose | Where used | Required in production | Failure impact |
|---|---|---|---|---|
| Stripe | SaaS billing + Connect marketplace payments | `lib/stripe.ts`, `app/_actions/create-*-checkout.ts`, `app/api/stripe/**/webhook` | Yes | No billing/booking-payment sync; webhooks are the only sync path (README.md:42-49) |
| Resend | Transactional email | `lib/notifications.ts`, `lib/auth.ts`, `worker/index.ts` | Yes | Auth emails fail inline (user-visible); booking/invite/reminder emails fail silently unless caught by `NotificationLog` audit |
| Cloudinary | Service photo uploads | `lib/media-security.ts`, `app/api/media/upload/route.ts` | Only for image uploads | Upload endpoint returns `503`; service form blocks the image field only (`.env.example:68-70`) |
| Google OAuth | Social sign-in | `lib/auth.ts:139-144` | Optional (password login still works) | Google sign-in button fails; no other impact |
| Sentry | Error tracking | `sentry.server.config.ts`, `sentry.edge.config.ts`, `instrumentation.ts`/`instrumentation-client.ts`, `worker/index.ts` | Optional (DSN-absent = documented safe no-op) | Loss of error visibility only |
| Better Stack (Logtail) | Searchable log sink | `lib/logger.ts` | Optional (paired vars, validated together-or-neither) | Falls back to stdout-only logging (current default) |
| Vercel Analytics | Web analytics | `app/layout.tsx:6` (`@vercel/analytics/next`) | No | Loss of analytics only |
| Railway | Hosting (web, worker, managed Postgres, managed Redis) | Deployment target — see §18 | Per docs, yes | Cannot be verified from repo alone (infra, not code) |

**Not found**: any AI/LLM provider (OpenAI, Anthropic, etc. — zero references anywhere; `README.md:13` explicitly states AI dependencies were removed until a safe design exists), any maps/geolocation provider, any SMS/WhatsApp provider, any provider other than Stripe for payments.

---

## 17. Environment Variables

Names only, grouped per `.env.example` (96 lines, read in full) and `lib/env.ts`. **No secret values are reproduced here or were exposed during this audit.**

```text
DATABASE
  DATABASE_URL                 — owner role, migrations only, never used at runtime
  RUNTIME_DATABASE_URL         — restricted app_runtime role, used by web+worker, subject to RLS

REDIS
  REDIS_URL                    — rate limiting, Better Auth secondary storage, BullMQ

AUTH
  BETTER_AUTH_SECRET
  BETTER_AUTH_URL
  GOOGLE_CLIENT_ID
  GOOGLE_CLIENT_SECRET
  HEALTHCHECK_SECRET           — bearer token for /api/internal/health
  CONSENT_IP_HASH_SECRET       — HMAC for hashing IPs in consent/audit records
  TRUSTED_PROXY_IP_HEADER      — enum: cf-connecting-ip | x-real-ip | x-forwarded-for

PAYMENTS
  STRIPE_SECRET_KEY
  NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY   — client-exposed (publishable key, safe by design)
  STRIPE_BILLING_WEBHOOK_SECRET
  STRIPE_CONNECT_WEBHOOK_SECRET
  STRIPE_PRICE_STARTER_MONTHLY
  STRIPE_PRICE_GROWTH_MONTHLY
  STRIPE_PRICE_PRO_MONTHLY
  E2E_STRIPE_CONNECT_ACCOUNT_ID        — test-only, used by tests/e2e/global-setup.ts

EMAIL
  RESEND_API_KEY
  EMAIL_FROM

STORAGE
  CLOUDINARY_CLOUD_NAME
  CLOUDINARY_API_KEY
  CLOUDINARY_API_SECRET
  (CLOUDINARY_URL intentionally NOT consumed — docs/DEPLOYMENT.md:35)

AI
  — none found —

ANALYTICS
  — no dedicated env var; @vercel/analytics used with no configuration key required —

SENTRY
  SENTRY_DSN                           — server/edge/worker
  NEXT_PUBLIC_SENTRY_DSN                — client-exposed (DSN is designed to be public)

OTHER
  LOGTAIL_SOURCE_TOKEN, LOGTAIL_INGESTING_HOST   — optional, validated together-or-neither
  LOG_LEVEL
  NEXT_PUBLIC_APP_URL                   — client-exposed
  NEXT_PUBLIC_ROOT_DOMAIN               — client-exposed, drives subdomain routing
```

**Client-exposed (`NEXT_PUBLIC_*`) variables**: `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_ROOT_DOMAIN`, `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`. All four are appropriately public-safe values (root domain, publishable key, a DSN designed to be public, app URL) — **no incorrectly-exposed secret was found**.

**Required at build time**: none block `next build` itself except via `scripts/check-runtime-env.ts`, which both `build` and `start` scripts run first (`package.json:11,13`) — i.e. the app fails fast on missing required vars before serving traffic, rather than at first request. **Required at server runtime**: the full `lib/env.ts` schema for the web process; a smaller subset (DB, Redis, Resend, email, logging, Sentry) for the worker. **Required at client runtime**: only the four `NEXT_PUBLIC_*` vars above.

---

## 18. Vercel / Railway

**Repository evidence:**
- `Dockerfile` (multi-stage `node:22-alpine`, `CMD ["pnpm","start"]`) and `docker-compose.yml` (`web`, `worker`, `migrate` one-shot, `postgres`, `redis` services) — the compose file's own header comment states it is **for local development only**; "production (Railway) uses managed Postgres/Redis."
- `docs/backup-restore.md:16-31` — a full Railway-specific backup/restore runbook (`railway run --service postgres pg_dump ...`, `<host>.railway.app`).
- `docs/HANDOFF-2026-07-13.md:87` — "web and worker must remain stateless and scale horizontally on Railway."
- `docs/LAUNCH-READINESS.md:215` — subprocessor list names "Railway (hosting), Stripe (payments), Resend..."
- `app/api/internal/health/route.ts` reads `RAILWAY_GIT_COMMIT_SHA` first, falling back to `VERCEL_GIT_COMMIT_SHA`, then `"dev"` — Railway checked first (implying it's primary), while the code still tolerates a Vercel deployment.
- `vercel.json` exists but contains **only** `{ "buildCommand": "prisma generate && next build" }` — no cron, no functions config, no regions.
- `@vercel/analytics` is imported and actually used in `app/layout.tsx:6` (confirmed usage, not just a dependency).
- `.env.example:12-16` and `docs/DEPLOYMENT.md:36` discuss Vercel-specific `x-forwarded-for` trust behavior as one of two supported deployment topologies (the other being Cloudflare-in-front, using `cf-connecting-ip`).
- CI (`.github/workflows/ci.yml`): install → `pnpm audit --prod --audit-level high` → lint → typecheck → Prisma migration-drift check (against a shadow Postgres) → `next build` → `pnpm test` (Testcontainers-provisioned ephemeral Postgres + a real `redis:7-alpine` service container).
- `codeql.yml` — weekly scheduled + push/PR CodeQL scan (`javascript-typescript`).
- `.github/dependabot.yml` present (automated dependency-update PRs).
- No Kubernetes, Terraform, Pulumi, or other IaC files found anywhere.

**Cannot be verified from the repository alone:**
- Whether Vercel is actually in use in production today, or kept only as a documented/portable fallback — the evidence (`vercel.json`, `@vercel/analytics` usage, the `VERCEL_GIT_COMMIT_SHA` fallback) is consistent with either interpretation.
- Actual current DNS/CDN topology — `docs/LAUNCH-READINESS.md:150` notes Cloudflare-in-front-of-Railway is the intended target but "not yet run against the real Railway instance" per the team's own docs, i.e. **even the authors flag this as unconfirmed operationally**.
- Whether a Neon-hosted Postgres was used at some point — `docs/DEPLOYMENT.md:28` and `lib/env.ts` comments mention "Railway, Neon, Supabase" generically as examples of URL-scheme-compatible providers; this reads as defensive/portable design, not confirmation of a specific current provider.
- Actual production `app_runtime` RLS enforcement status (§6) — depends on an out-of-repo manual DB step.
- Real wildcard-DNS configuration for `*.bladiq.com` — inferred from code behavior, not observable from the repo.

---

## 19. Error Handling

- **Route-level React error boundary**: only one found — `app/(protected)/dashboard/error.tsx`. **No root-level `app/error.tsx`, no `app/global-error.tsx`, no `app/not-found.tsx`** were found anywhere in the repo (confirmed by directory search) — unhandled errors/404s outside the dashboard fall back to Next.js's built-in default pages, not a custom one.
- **API/webhook errors**: `lib/http-errors.ts` provides shared helpers (`unauthorized`, `tooManyRequests`, etc., seen used in `app/api/gdpr/*`) for consistent JSON error responses.
- **Server Action errors**: `next-safe-action`'s `ActionError` pattern (seen throughout `app/_actions/*` and `lib/safe-action.ts`) — errors are typed and surfaced to the client form state rather than thrown raw.
- **Database errors**: the booking-overlap exclusion-constraint violation is specifically pattern-matched and converted to a friendly message (§9); other Prisma errors were not exhaustively traced beyond this.
- **Redis errors**: explicit `error` event listeners on both the rate-limit client and BullMQ connections log (and Sentry-report, for BullMQ) instead of crashing the process (§14) — a deliberate, documented fix for Node's default unhandled-`error`-event-crashes-the-process behavior.
- **Authentication errors**: Better Auth's own error surface, consumed by the sign-in/sign-up forms; no custom global auth-error handler beyond that was found.
- **Booking errors**: handled specifically for the overlap case (above); other validation errors surface as `ActionError` messages from Zod-validated Server Action inputs.
- **Payment errors**: webhook signature-verification failures are rejected by `stripe.webhooks.constructEvent` throwing; `payment_intent.payment_failed` is an intentional no-op in the Connect webhook (documented: no reliable booking mapping for that event) — checkout expiry/async-payment-failure are the actual booking-cancellation triggers instead.
- **Global JS error capture**: via Sentry's `onRequestError` hook (`instrumentation.ts:16-30`), which tags every captured error with `route.path`, `route.type`, and (when resolvable) `tenant.slug` — see §20.

---

## 20. Observability

- **Error tracking**: Sentry (`@sentry/nextjs`/`@sentry/node ^10.65.0`), configured separately for server (`sentry.server.config.ts`), edge (`sentry.edge.config.ts`), browser (`instrumentation-client.ts`), and the worker (its own `Sentry.init` call in `worker/index.ts`, since the worker doesn't go through Next.js's `instrumentation.ts`). DSN-absent is an explicit, documented safe no-op.
- **Request/tenant tagging**: `instrumentation.ts`'s `onRequestError` hook tags every Sentry event with `route.path`, `route.type`, and `tenant.slug` (resolved from the `Host` header via the same `resolveTenantSlug` used for routing) — enabling per-tenant error filtering without cross-referencing timestamps against logs manually (own code comment explains this motivation).
- **Structured logging**: Pino (`lib/logger.ts`), JSON-structured, shared by web and worker. Explicit code comment: **never log customer PII (name/email/phone) — only IDs** (bookingId, customerId, organizationId, userId). `AsyncLocalStorage`-based request context (`requestId`, `organizationId`, `userId`) is attached once per request in the safe-action chain and auto-included in every `logger()` call within that request.
- **Log shipping**: optional Better Stack (Logtail) sink, added as a second Pino transport target alongside stdout when both `LOGTAIL_SOURCE_TOKEN` and `LOGTAIL_INGESTING_HOST` are set; falls back to stdout-only (current default, consistent with Railway's log capture) otherwise.
- **Health checks**: two endpoints —
  - `app/api/health/route.ts` — public liveness check, deliberately reveals no topology/version info (per code comment cited by the earlier research pass).
  - `app/api/internal/health/route.ts` — authenticated (`Authorization: Bearer <HEALTHCHECK_SECRET>`, constant-time comparison via `timingSafeEqual`) dependency health: Postgres (`checkDatabaseHealth`), Redis (ad-hoc ping with latency), and BullMQ queue depth (`booking-notifications` waiting+active+delayed counts), returning `200`/`ok` or `503`/`degraded`, plus a `version` field sourced from `RAILWAY_GIT_COMMIT_SHA`/`VERCEL_GIT_COMMIT_SHA`/`"dev"`.
- **Audit trail**: `AuditLog` model (organization-nullable, platform events use `NULL`) records events like `DPA_ACCEPTED`, `BOOKING_CREATED`, `PAYMENT_REFUNDED`, `DATA_EXPORTED`, `CUSTOMER_ERASED`, with a documented retention policy (90 days for marketing-type events, 3 years for booking/payment/erasure events per the schema doc-comment) — see also `docs/data-retention-policy.md` and `scripts/purge-retention.ts`.
- **Notification delivery audit**: `NotificationLog` (append-only) — see §11, §16.
- **Tracing**: no distributed-tracing/OpenTelemetry setup found beyond what Sentry's SDK provides implicitly.
- **Monitoring dashboards**: none found in-repo (expected — these live in Sentry/Railway/Better Stack, not the codebase).

---

## 21. Security Surface Map

```text
Public endpoints (no auth required):
  - app/api/health                              liveness only, no topology leaked
  - app/api/stripe/billing/webhook               Stripe-signature-verified
  - app/api/stripe/connect/webhook               Stripe-signature-verified
  - app/api/auth/[...all]                        Better Auth's own surface (login/signup/oauth/2fa)
  - {slug}.bladiq.com public storefront          org must be ACTIVE/TRIALING & isListed for directory
  - public booking wizard (Server Actions)       publicTenantActionClient — IP+org rate-limited
  - app.bladiq.com discovery/search              cross-tenant read-only, platform-scoped query
  - app/(marketing)/find/[city]                  cross-tenant read-only directory
  - QuoteRequestForm submission                  public, rate-limited (per earlier research pass)

Authenticated endpoints (session required, no RBAC):
  - customerActionClient actions (bookings, messages, coupons, profile — own identity only)
  - app/api/gdpr/export, app/api/gdpr/erase       session + 3/24h rate limit each

Owner/staff endpoints (session + membership + RBAC + MFA-grace + trial-check):
  - all app/(protected)/dashboard/** pages and their Server Actions
  - staff write operations additionally trial-gated (staffWriteActionClient)

Admin endpoints:
  - app/superadmin/**                             role === "superadmin", hard 2FA requirement (no grace)
  - platformAdminActionClient actions             runWithPlatformScope (explicit cross-tenant bypass)

Webhooks:
  - Stripe billing + Connect (above) — signature-verified, idempotency-ledgered

Uploads:
  - app/api/media/upload                          Cloudinary-backed; 503 if not configured

Third-party APIs called by this app:
  - Stripe, Resend, Cloudinary, Google OAuth, Sentry, optionally Better Stack

Dynamic subdomains:
  - {slug}.bladiq.com — trust boundary is the raw Host header (§3); depends on correct
    reverse-proxy configuration (documented, not code-enforced) to prevent Host-header spoofing

Database:
  - Postgres; app-level Prisma-extension tenant scoping is the confirmed-active layer;
    RLS is prepared but its production enforcement cannot be confirmed from the repo (§6)

Redis:
  - rate limiting, Better Auth session cache, BullMQ — fail-closed on rate limiting,
    degraded-not-crashed on connection errors (§14)

Admin functionality:
  - see app/superadmin/** above

Payment endpoints:
  - the two Stripe webhooks, plus Server Actions that create Checkout Sessions
    (create-booking-payment-checkout, create-subscription-checkout, create-connect-onboarding,
    create-billing-portal) — all behind an appropriate actionClient tier

AI endpoints:
  - none found (no AI/LLM integration exists in this codebase)
```

**Where authorization decisions occur**: exclusively in `lib/safe-action.ts`'s layered client chain (§12) plus the webhook handlers' own signature verification — never in `proxy.ts`.

---

## 22. API / Server Action Inventory

**API routes** (`app/api/**/route.ts`, 8 files — full inventory):

| Endpoint | Method | Auth | Tenant | Purpose | Data access |
|---|---|---|---|---|---|
| `/api/auth/[...all]` | GET, POST | Better Auth's own | N/A | Login/signup/OAuth/2FA/session mgmt | Postgres (raw client), Redis |
| `/api/gdpr/export` | GET | Session | Cross-org (own data only) | GDPR Art. 20 data export | `Customer`+`Booking` across the user's orgs |
| `/api/gdpr/erase` | POST | Session | Cross-org (own data only) | GDPR Art. 17 erasure | Anonymizes `Customer` rows; deletes `User` only if no active memberships remain |
| `/api/health` | GET | None | N/A | Public liveness | None (no topology revealed) |
| `/api/internal/health` | GET | Bearer `HEALTHCHECK_SECRET` | N/A | Dependency health (DB/Redis/queue depth) | Postgres, Redis, BullMQ job counts |
| `/api/media/upload` | POST | (staff, per earlier pass) | Tenant | Service photo upload | Cloudinary |
| `/api/stripe/billing/webhook` | POST | Stripe signature | Cross-tenant (platform scope) | SaaS subscription lifecycle sync | `Organization` billing fields, `StripeEvent` ledger |
| `/api/stripe/connect/webhook` | POST | Stripe signature | Cross-tenant (platform scope) | Booking payment/refund/Connect-account sync | `Booking`, `Organization.stripeConnectAccountId`/capabilities, `StripeEvent` ledger |

**Server Actions** (`"use server"`, 32 files under `app/_actions/`):

```
accept-invitation, cancel-my-booking, claim-coupon, create-billing-portal,
create-booking-payment-checkout, create-connect-onboarding, create-customer-booking,
create-manual-booking, create-organization, create-public-booking, create-subscription-checkout,
dashboard-operations, get-agenda-bookings, get-dashboard-availability, get-dashboard-metrics,
get-my-conversation, get-public-availability, get-staff-conversation, invite-member,
list-my-bookings, list-staff-conversations, log-mfa-change, manage-members, manage-operations,
record-consent, reply-to-message, send-message, set-password, submit-quote-request,
update-profile, update-quote-request-status, validate-coupon
```
(Two similarly-named files — `create-public-booking.schemas.ts`, `manage-operations.schemas.ts` — are **not** Server Actions; they are shared Zod schema modules that only mention `"use server"` in an explanatory comment, verified by checking the directive isn't a top-of-file statement.)

Each action is gated by one of the five `actionClient` tiers described in §6/§12 (`publicTenantActionClient`, `tenantActionClient`, `staffActionClient`/`staffWriteActionClient`, `customerActionClient`, `platformAdminActionClient`), which determines its effective auth/tenant/RBAC requirements — a full per-action table was not built (32 actions × tier lookup) but the tier-selection logic itself is fully documented in §6.

---

## 23. Current User Journeys

### Owner (all steps confirmed in code — see §4 for full detail)
```text
Landing (bladiq.com)
→ Sign up (email+password or Google)
→ Onboarding (2-step wizard: identity/address, then legal/Impressum + DPA)
→ createOrganization (Organization + owner Member + default Location + Impressum, atomic)
→ Dashboard ({slug}.bladiq.com/dashboard) — setup-completion banner until
  Staff + Service + StaffWorkingHours + StaffService all exist
```
No missing steps found relative to what the code implements.

### Customer
```text
app.bladiq.com (discovery: search / category filter / featured list — no true geolocation)
→ select a business → {slug}.bladiq.com public storefront (SSR, service+staff list)
→ booking wizard → getAvailableSlots() → select slot
→ createBooking (guest or logged-in) → Stripe Connect checkout (if payment required)
→ webhook confirms → confirmation email (+ .ics) + T-24h reminder
→ customer account: booking history, cancel (with fee policy), in-app chat with staff (polling)
```
**Missing relative to the product-vision brief**: no reschedule step, no push notifications, no true geolocation/distance-based discovery, no favorites, no native mobile app (web-only, though the discovery app's own code comment describes it as intended to be wrapped in a TWA/WKWebView shell — not itself evidence that such a wrapper exists in this repo).

---

## 24. Future Architecture Constraints

Based strictly on what exists today:

- **Mobile apps (iOS/Android)**: the "core backend" a native app would consume is currently **Server Actions**, not a REST/GraphQL API — Server Actions are not directly callable from a native client. A mobile app would need either a new API-route layer wrapping the existing `lib/services/*` functions, or GraphQL/REST facade work; the domain logic itself (`lib/services/*`, `lib/scheduling/availability.ts`, `lib/rules/*`) is cleanly separated from the Next.js request layer and looks reusable. The discovery app's own doc-comment (`app/app/page.tsx:13`) anticipates a TWA/WKWebView wrapper as the near-term mobile strategy, not a native rewrite.
- **Tenant resolution for a mobile client**: today's tenant resolution is 100% host-header-based (§3, §6); a native app has no "Host header" in the same sense, so a mobile-facing API would need an alternative tenant-identification mechanism (e.g. an explicit tenant/org id in the request, re-validated against membership server-side, mirroring what `tenantActionClient` already does for the web).
- **Geolocation/recommendations**: zero existing infrastructure (no lat/lng fields, no geo index, no ranking signals beyond `listedAt`) — this would be new work, not an extension of something partially built.
- **Payments**: the Stripe Connect direct-charge model with a hardcoded 2.4% platform fee is deeply embedded in `create-booking-payment-checkout.ts`; adding a second payment provider (e.g. for markets where Stripe Connect isn't available) would require a new abstraction layer, not a config change.
- **Messaging**: the current chat is polling-based (8s) and would not scale well to a high-message-volume/real-time expectation without introducing WebSockets/SSE or a managed realtime service.
- **Scaling**: both web and worker are documented as designed to be stateless and horizontally scalable (`docs/HANDOFF-2026-07-13.md:87`); Redis-backed rate-limiting and Better Auth secondary storage were specifically built to support multi-instance web deployment (§12, §14).
- **RLS as a scaling/security constraint**: until `app_runtime` connection is confirmed active in production, the *only* enforced tenant boundary is application code — any future service (e.g. a mobile BFF, a data pipeline, an admin tool) that queries Postgres directly, bypassing `lib/db.ts`, would have no tenant isolation at all unless it also connects as `app_runtime` under RLS or reimplements the Prisma-extension logic.
- **i18n**: `next-intl` with `de`/`en`/`pt` locales is already wired through the tenant page, email templates, and the discovery app — a reasonable foundation for further localization, but tied to `Organization.defaultLocale`/`Customer` locale fields, not a user-agent/geo-based auto-detection (not verified either way in this pass).

---

## 25. Product Vision vs. Current Implementation — Summary Table

| Area | Status |
|---|---|
| Multi-tenant subdomain routing | ✅ CURRENTLY IMPLEMENTED |
| Owner onboarding & business creation | ✅ CURRENTLY IMPLEMENTED |
| Booking engine (availability, race-safe creation, cancellation) | ✅ CURRENTLY IMPLEMENTED |
| Rescheduling | ❌ NOT IMPLEMENTED |
| Stripe Connect payments + deposits | ✅ CURRENTLY IMPLEMENTED |
| Refund initiation from the app | ❌ NOT IMPLEMENTED (Dashboard-only) |
| Transactional email + reminders | ✅ CURRENTLY IMPLEMENTED |
| In-app chat | 🟡 PARTIALLY IMPLEMENTED (polling, not real-time) |
| WhatsApp / SMS / push notifications | ❌ NOT IMPLEMENTED |
| Customer discovery app (search, categories) | ✅ CURRENTLY IMPLEMENTED |
| Geolocation-based / distance-ranked discovery | ❌ NOT IMPLEMENTED (city-string match only) |
| Recommendations engine | 🟡 PARTIALLY IMPLEMENTED (recency proxy only) |
| Favorites | ❌ NOT IMPLEMENTED |
| Native iOS/Android apps | ⚪ PRODUCT VISION — not implemented; TWA/WKWebView wrapper anticipated in a comment, not present in this repo |
| AI receptionist / any AI feature | ⚪ PRODUCT VISION — explicitly removed per README.md:13, zero AI code present |
| Postgres RLS as an enforced boundary | 🟡 PARTIALLY IMPLEMENTED — policies exist, production activation unverifiable from repo |

---

## 26. Final Architecture Diagram

```mermaid
flowchart TD
    Owner["Owner browser"] -->|"bladiq.com, {slug}.bladiq.com/dashboard"| Proxy
    Customer["Customer browser"] -->|"app.bladiq.com, {slug}.bladiq.com"| Proxy
    Proxy["proxy.ts (host-based tenant routing)\nNo auth here — routing only"]

    Proxy -->|"root domain"| Marketing["app/(marketing)/**, sign-up, sign-in, onboarding"]
    Proxy -->|"app.{root}"| Discovery["app/app/** (discovery: search, categories)"]
    Proxy -->|"{slug}.{root}, non-reserved path"| Storefront["app/t/[slug]/** (public storefront + customer account)"]
    Proxy -->|"{slug}.{root}, reserved path (/dashboard etc.)"| Dashboard["app/(protected)/dashboard/**"]

    Marketing --> SafeAction
    Discovery --> SafeAction
    Storefront --> SafeAction
    Dashboard --> SafeAction

    SafeAction["lib/safe-action.ts\n(session + membership + RBAC + MFA + trial checks)\n= the real auth/authz boundary"] --> Services

    Services["lib/services/*.ts\n(booking, organization, customer, member, directory, ...)"] --> DB
    Services --> Redis1["Redis: rate-limit, Better Auth cache"]
    Services --> BullEnqueue["BullMQ enqueue (lib/notifications.ts)"]

    DB["lib/db.ts — scoped Prisma Client Extension\n(AsyncLocalStorage tenant context, organizationId injection)"] --> Postgres[("PostgreSQL\ncomposite tenant FKs + RLS policies\n(RLS enforcement in prod unverified)")]

    BullEnqueue --> RedisQueue[("Redis\n(BullMQ queues)")]
    RedisQueue --> Worker["worker/index.ts\n(separate process: 5 BullMQ workers)"]
    Worker --> Resend["Resend (transactional email)"]
    Worker --> DB

    StripeWebhooks["app/api/stripe/{billing,connect}/webhook"] -->|"runWithPlatformScope"| DB
    Services -->|"create Checkout Session"| Stripe["Stripe (Billing + Connect)"]
    Stripe -->|"webhook events"| StripeWebhooks

    Services --> Cloudinary["Cloudinary (image upload)"]
    SentryCap["instrumentation.ts onRequestError"] --> Sentry["Sentry"]
    Services --> Logger["lib/logger.ts (Pino)"] --> Stdout["stdout / Railway logs"]
    Logger -.->|"optional"| Logtail["Better Stack (Logtail)"]
```

---

## 27. Final Report Summary

### Current Architecture

Bladiq is a **single Next.js 16 (App Router) monolith** plus **one separate BullMQ worker process**, sharing one codebase and one PostgreSQL database. There is no separate backend service, no microservices, and no multi-package monorepo despite pnpm workspace syntax being present. Multi-tenancy is real and host-based: a custom `proxy.ts` (Next 16's `middleware.ts` replacement) resolves a tenant slug from the raw `Host` header and rewrites requests accordingly, while a layered `next-safe-action` client chain re-resolves and re-verifies tenant membership on every server call — this chain, not the proxy, is the actual authentication/authorization boundary. Tenant data isolation is enforced by an unusually thorough three-to-four-layer design: AsyncLocalStorage context, a Prisma Client Extension that auto-scopes queries and blocks cross-tenant writes, database-level composite foreign keys, and (pending confirmed production activation) Postgres RLS. The booking engine, Stripe Connect payments (including deposits), transactional email, and the customer discovery app are all genuinely implemented, not scaffolding. Rescheduling, refund initiation, WhatsApp/SMS, push notifications, true geolocation, favorites, and any AI feature are not implemented.

### Confirmed Components

Next.js 16 App Router monolith · separate BullMQ worker process · PostgreSQL 16-class + Prisma 6.18 with composite-FK tenant isolation and prepared-but-unconfirmed RLS · Better Auth (sessions, organizations/RBAC, Google OAuth, TOTP 2FA, superadmin) · host-based tenant routing via `proxy.ts` · Stripe Billing + Stripe Connect (deposits, refund sync, no refund initiation) · Resend transactional email via BullMQ worker · Redis for rate-limiting/auth cache/queues · Cloudinary image uploads · Sentry + Pino structured logging with tenant-tagged errors · GDPR export/erase endpoints · CI with lint/typecheck/build/test/migration-drift/dependency-audit gates · CodeQL scanning · Railway as the documented deployment target with a `vercel.json`/`@vercel/analytics` presence of unconfirmed production significance.

### Unknowns (cannot be determined from the repository)

- Whether Vercel is actually serving production traffic today, or only kept as a portable fallback.
- Whether the `app_runtime` restricted database role (and therefore RLS enforcement) has actually been activated on the production database — this is an out-of-repo manual step per `docs/DEPLOYMENT.md`.
- Actual DNS/wildcard-subdomain configuration for `*.bladiq.com`, and whether Cloudflare (or another reverse proxy) is actually in front of the origin trimming/validating the `Host` header.
- Real production connection-pooling configuration (PgBouncer or equivalent).
- Whether any TWA/WKWebView native wrapper for the discovery app exists outside this repository.
- Exact PostgreSQL server version and Redis provider/version in production.

### Architectural Risks / Questions

1. `proxy.ts` trusts the raw `Host` header with no `x-forwarded-host` handling — if the reverse proxy in front of production does not strip/validate a client-supplied `Host` header, tenant selection could potentially be spoofed. This is documented as a known pre-production gap, not fixed in code.
2. RLS policies exist but their real-world enforcement depends entirely on the app connecting as `app_runtime` in production — if that manual step was skipped or reverted, tenant isolation rests solely on application code (the Prisma extension), with no database-level backstop.
3. Refunds can only be *initiated* from the Stripe Dashboard, not from the app — any refund workflow promised to owners/customers in-product does not exist yet.
4. No reschedule feature — customers/staff can only cancel and rebook, which changes booking history/audit semantics compared to a true reschedule.
5. The in-app chat's 8-second polling will not scale gracefully to real-time expectations or high message volume.
6. `Booking.cancelledBy` and `Message.senderUserId` are raw non-FK user ids by design (since `User` isn't tenant-scoped) — any future feature joining across these fields needs to account for that lack of referential integrity.
7. `PENDING` exists in the `BookingStatus` enum with no code path that sets it — worth confirming with the team whether it's dead code or reserved for a planned feature.

### Recommended Next Investigation

Before finalizing production infrastructure, security, or scaling decisions, verify (outside this repo):
1. Vercel account/project — is anything actually deployed there today, or is `vercel.json` vestigial?
2. Railway project configuration — actual service topology, environment variables set, current `app_runtime` password rotation status, and whether `RUNTIME_DATABASE_URL` (not `DATABASE_URL`) is what web/worker actually use in production.
3. DNS — is `*.bladiq.com` a wildcard record, and where does it point (Railway, Vercel, Cloudflare)?
4. Database hosting — confirm the actual Postgres provider/version and whether RLS is truly active (`SELECT rolname FROM pg_roles` as used by the app; check `current_setting('app.tenant_id')` behavior against a live query).
5. Redis hosting — provider, `noeviction` policy confirmation, TLS configuration.
6. Reverse-proxy/CDN configuration — is Cloudflare (or equivalent) actually in front of the origin, and does `TRUSTED_PROXY_IP_HEADER` in production match that reality?
7. Production environment variable inventory — confirm every variable in §17 is actually set with real (non-placeholder) values, and that none of the `NEXT_PUBLIC_*` values inadvertently differ from what's documented here.
8. Stripe Dashboard — live vs. test mode status, webhook endpoint configuration for both `/api/stripe/billing/webhook` and `/api/stripe/connect/webhook`, and whether a manual refund process is documented for support staff.

### Critical Questions for Architecture Decision

1. Is Railway the sole, committed-to production host, or should the Vercel-compatible code paths be treated as a live option worth preserving/testing?
2. Has the `app_runtime` RLS-enforced role actually been provisioned and is it the one used in production — and if not, what is the timeline to close that gap?
3. What is the intended mobile strategy — a TWA/WKWebView wrapper around the existing `app.bladiq.com` experience, or a native app requiring a new API layer on top of the current Server-Action-based backend?
4. Is a formal REST/GraphQL API layer needed (for mobile, or third-party integrations), given the current backend logic is expressed as Next.js Server Actions rather than a provider-agnostic API?
5. Should refund initiation move into the app, and if so, what approval/audit workflow should gate it given the current Stripe-Dashboard-only process?
6. Is the current polling-based chat (8s) acceptable for the target scale, or should a real-time transport be prioritized before broader rollout?
7. What is the plan (if any) for true geolocation-based discovery, given `Permissions-Policy: geolocation=()` currently disables it outright and no lat/lng data model exists?
8. Who owns closing the documented `x-forwarded-host`/reverse-proxy-trust gap before beta/production traffic, and what is the target timeline?
9. Is the `BookingStatus.PENDING` enum value dead code, or does it need a code path — worth resolving before any schema/status-machine refactor?
10. What is the actual SLA/expectation for Redis availability, given rate-limiting fails closed (rejects requests) rather than failing open when Redis is down?
