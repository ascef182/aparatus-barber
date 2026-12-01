# Bladiq Product

## Audience and promise

Bladiq serves owner-operated barbershops, hair salons, nail studios, and beauty salons in Brazil, launching from the founder's home market (remote, no local team required for onboarding or support).

**Promise:** own your customer relationship, take bookings and deposits around the clock, and protect the working day without marketplace commission on customers you bring yourself.

## Product principles

- Make the next operational decision obvious on desktop and mobile.
- Protect revenue through reliable availability, deposits, reminders, and clear cancellation rules.
- Treat tenant isolation, payment integrity, and explainable financial data as product features.
- Keep the business and customer experience usable in Portuguese (primary), English, and German.
- Prefer a focused workflow over a generic local-business feature grid.
- Meet WCAG AA, keyboard, reduced-motion, and non-color-only status expectations.

## Commercial model

- Assisted beta: 30-day pilot, then Founder Plan at R$59/month for 12 months for the first 20 partners.
- General availability: 7-day self-service trial, then one of three flat per-barbershop plans (hypothesis to validate, see `docs/superpowers/specs/2026-11-27-mvp-competitive-positioning-design.md`). The 7 days is the value implemented in code (`TRIAL_DAYS` in `lib/services/organization-service.ts`) and the one the published Terms commit to; do not quote 14 in sales material.

  | Plan | For | Price per month |
  | --- | --- | --- |
  | Solo | 1 professional | R$59,90 |
  | Equipe | up to 3 professionals | R$74,90 |
  | Barbearia | up to 6 professionals, 1 location | R$99,90 |
  | Rede | several locations | on request, only after the single-barbershop plans are validated |

- Pricing is flat per barbershop: no charge per extra chair inside a plan, and no booking commission. The limits live in `PLAN_LIMITS` (`lib/billing/plan-limits.ts`), which is the source for the pricing page and the billing screen. The old Starter, Growth, and Pro plans are retired and are never offered; their enum values remain in the database only because dropping an enum value is costly.
- Offer packaging (2026-09-29): the Founder Plan is sold as the **Protocolo Agenda Blindada** — done-with-you setup, migration kit, and direct founder support on top of the product. A result-based "Cadeira Protegida" guarantee is implemented behind `GUARANTEE_ENABLED` in `lib/marketing/offer.ts` and stays off until legal review. See `docs/marketing/grand-slam-offer.md`.
- No directory commission during validation. The directory is a free SEO/discovery surface, not a guaranteed lead source.
- Stripe processing fees remain transparent and separate.

## Boundaries

- Public onboarding supports `BARBERSHOP`, `HAIR_SALON`, `NAIL_SALON`, and `BEAUTY_SALON`.
- In scope from Phase 3: a simple product shop (customers reserve on the booking page and pick up at the barbershop) and a daily cash register (service plus products plus payment method). Phase 3 touches payment and financial data, so it goes through a security review before release.
- Still out of scope: fiscal integration, full inventory management, multi-location chain features (Rede), native mobile apps, construction quotes, and regulated medical workflows.
- AI returns only after evidence supports a safe receptionist product connected to real availability, booking changes, and human escalation.

## Rescheduling and refunds

- Customers reschedule their own booking from their account, keeping the same service and professional. It is free inside the free-cancellation window, at most 2 times per booking, and only for bookings that are confirmed or pending and have not started. Outside the window or past the limit, the customer is told why in plain text and is pointed to the barbershop.
- The barbershop can reschedule any not-yet-started confirmed or pending booking at any time, ignoring the customer's window and limit.
- A deposit already paid stays valid for the new time. Rescheduling never creates a new charge.
- When the barbershop cancels, the customer gets the online payment back in full, even inside the late-cancellation window. When the customer cancels inside the free window, the deposit is refunded. After the window, the barbershop decides whether to refund or keep the deposit, and that decision is recorded.
- The rules are shown to the customer before they pay.

## Measures

North star: confirmed/protected revenue processed through Bladiq per active business.

Activation is a published booking page in under 15 minutes and a first booking within 7 days. Supporting measures are weekly active owners, payment attachment, no-show rate, completed bookings, 4/12-week tenant retention, notification reliability, and support incidents per 100 bookings.
