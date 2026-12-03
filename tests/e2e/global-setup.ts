import "dotenv/config";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

/**
 * Slug fixo (não aleatório) — precisa resolver via hosts local uma única
 * vez (`pnpm dev:hosts add e2e-test`), não a cada run. Setup faz
 * find-or-create: apaga qualquer resquício de um run anterior que tenha
 * falhado no teardown, antes de recriar do zero.
 *
 * Conecta como owner (DATABASE_URL), igual scripts/reset-dev-account.ts —
 * script administrativo de dev, não tráfego de runtime (bypassa RLS de
 * propósito pra seedar em qualquer organização).
 */
const SLUG = "e2e-test";
const FIXTURE_PATH = "./tests/e2e/.fixture.json";

/**
 * Sentry BLADIQ-7: uma Organization real em produção apareceu com
 * stripeConnectAccountId = "acct_e2e_test_placeholder" (o fallback definido
 * abaixo) — evidência de que este setup já rodou (ou gravou) contra um banco
 * que era produção. Mesma checagem de scripts/reset-dev-account.ts
 * (assertLocalDatabase): recusa rodar contra qualquer DATABASE_URL que não
 * pareça local, sem escape hatch por flag de CLI (Playwright globalSetup não
 * tem argv) — só uma env var explícita, pra nunca ser pulada por acidente.
 */
export function assertSafeToSeed() {
  const url = process.env.DATABASE_URL ?? "";
  const looksLocal = /localhost|127\.0\.0\.1|::1/i.test(url);
  if (!looksLocal && process.env.E2E_ALLOW_UNSAFE_DB !== "1") {
    throw new Error(
      `tests/e2e/global-setup.ts recusou rodar: DATABASE_URL não parece apontar para um banco local ` +
        `(${url.replace(/:[^:@]*@/, ":***@")}). Este setup apaga e recria dados por slug fixo ("${SLUG}") ` +
        `-- rodar contra produção corrompe dados reais (foi exatamente o que causou o Sentry BLADIQ-7). ` +
        `Defina E2E_ALLOW_UNSAFE_DB=1 somente se tiver certeza absoluta de que este não é um banco de produção.`,
    );
  }
}

export default async function globalSetup() {
  assertSafeToSeed();

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });

  try {
    const existing = await prisma.organization.findUnique({ where: { slug: SLUG } });
    if (existing) {
      await prisma.booking.deleteMany({ where: { organizationId: existing.id } });
      await prisma.organization.delete({ where: { id: existing.id } });
    }

    const organizationId = randomUUID();
    await prisma.organization.create({
      data: {
        id: organizationId,
        name: "E2E Test Business",
        slug: SLUG,
        subscriptionStatus: "TRIALING",
        defaultLocale: "en",
        // createBookingPaymentCheckout (app/_actions/create-booking-payment-checkout.ts)
        // bloqueia com "Pagamento online ainda não está disponível" sem os
        // dois campos abaixo -- sem isso o teste nunca chegava no redirect
        // pro Stripe Checkout, falhava antes mesmo de tentar. chargesEnabled
        // é só uma flag no nosso banco (fica true sempre aqui); já
        // stripeConnectAccountId precisa ser uma connected account de
        // teste que exista de verdade na conta Stripe usada localmente
        // (Dashboard test mode → Connect → criar uma conta de teste) --
        // sem isso a chamada real a checkout.sessions.create ainda falha,
        // só que no lado do Stripe em vez do nosso gate de app.
        stripeConnectAccountId: process.env.E2E_STRIPE_CONNECT_ACCOUNT_ID ?? "acct_e2e_test_placeholder",
        chargesEnabled: true,
      },
    });
    const location = await prisma.location.create({
      data: {
        organizationId,
        name: "Filial E2E",
        addressLine1: "Teststraße 1",
        postalCode: "10115",
        city: "Berlin",
      },
    });
    const staff = await prisma.staff.create({
      data: { organizationId, locationId: location.id, displayName: "Staff E2E" },
    });
    const service = await prisma.service.create({
      data: {
        organizationId,
        name: "Serviço E2E (pré-pagamento)",
        durationMinutes: 30,
        priceInCents: 3000,
        currency: "EUR",
        paymentMode: "FULL_PREPAYMENT",
      },
    });
    await prisma.staffService.create({
      data: { organizationId, staffId: staff.id, serviceId: service.id },
    });
    // Todos os dias da semana, aberto o dia inteiro — o teste roda em
    // qualquer horário/dia, sem depender de mockar Date.
    await prisma.staffWorkingHours.createMany({
      data: Array.from({ length: 7 }, (_, weekday) => ({
        organizationId,
        staffId: staff.id,
        weekday,
        startTime: "00:00",
        endTime: "23:59",
      })),
    });

    writeFileSync(FIXTURE_PATH, JSON.stringify({ slug: SLUG, organizationId }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}
