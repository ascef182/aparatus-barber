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
- General availability: 7-day self-service trial; Starter R$79, Growth R$149, Pro R$249. (7 days is the value implemented in code — `TRIAL_DAYS` in `lib/services/organization-service.ts` — and the one the published Terms commit to. This document said 14 until 2026-08-21; do not quote 14 in sales material.) Recalibrated 2026-09-24 against Trinks' real published pricing (R$76/month for 1-2 professionals, R$110 for 3-4 — negocios.trinks.com/planos) after discovering Trinks charges a flat subscription, not a booking commission as earlier drafts of this document assumed. Still not a full willingness-to-pay study.
- Offer packaging (2026-09-29): the Founder Plan is sold as the **Protocolo Agenda Blindada** — done-with-you setup, migration kit, and direct founder support on top of the product. A result-based "Cadeira Protegida" guarantee is implemented behind `GUARANTEE_ENABLED` in `lib/marketing/offer.ts` and stays off until legal review. See `docs/marketing/grand-slam-offer.md`.
- No directory commission during validation. The directory is a free SEO/discovery surface, not a guaranteed lead source.
- Stripe processing fees remain transparent and separate.

## Boundaries

- Public onboarding supports `BARBERSHOP`, `HAIR_SALON`, `NAIL_SALON`, and `BEAUTY_SALON`.
- POS/fiscal integration, inventory, native mobile apps, construction quotes, and regulated medical workflows are outside the launch scope.
- AI returns only after evidence supports a safe receptionist product connected to real availability, booking changes, and human escalation.

## Measures

North star: confirmed/protected revenue processed through Bladiq per active business.

Activation is a published booking page in under 15 minutes and a first booking within 7 days. Supporting measures are weekly active owners, payment attachment, no-show rate, completed bookings, 4/12-week tenant retention, notification reliability, and support incidents per 100 bookings.
