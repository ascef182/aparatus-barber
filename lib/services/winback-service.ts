import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { runWithPlatformScope, runWithTenant } from "@/lib/tenant-context";
import { assertOwned } from "@/lib/authz";
import { getResolvedRules } from "@/lib/services/settings-service";
import type { ResolvedRules } from "@/lib/rules/schemas";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type WinbackCandidate = {
  customerId: string;
  organizationId: string;
};

/**
 * Orgs elegíveis para a varredura de win-back (job diário) — nunca
 * SUSPENDED/CHURNED/PAST_DUE. Organization é o próprio limite do tenant,
 * client cru (mesmo padrão de organization-service.ts).
 */
export async function listActiveOrganizationIds(): Promise<string[]> {
  const orgs = await prisma.organization.findMany({
    where: { status: { in: ["ACTIVE", "TRIALING"] } },
    select: { id: true },
  });
  return orgs.map((o) => o.id);
}

/**
 * Candidatos a lembrete de reativação dentro do tenant ativo — chamar de
 * dentro de `runWithTenant`. Fail-closed por construção: sem
 * `marketingConsentAt`, o cliente nunca aparece no `where` — não é um
 * filtro de conveniência aplicado depois, é a condição que define a query.
 * `cooldownDays` garante que o mesmo cliente nunca é selecionado duas vezes
 * dentro da janela, nem precisa de lógica extra no worker pra isso.
 */
export async function listWinbackCandidates(
  winback: ResolvedRules["winback"],
): Promise<WinbackCandidate[]> {
  const now = new Date();
  const inactiveSince = new Date(
    now.getTime() - winback.inactivityThresholdDays * MS_PER_DAY,
  );
  const cooldownSince = new Date(
    now.getTime() - winback.cooldownDays * MS_PER_DAY,
  );

  const customers = await db.customer.findMany({
    where: {
      marketingConsentAt: { not: null },
      isBlocked: false,
      gdprErasedAt: null,
      OR: [
        { lastWinbackNudgeAt: null },
        { lastWinbackNudgeAt: { lt: cooldownSince } },
      ],
    },
    select: { id: true, organizationId: true },
  });
  if (!customers.length) return [];

  const customerIds = customers.map((c) => c.id);
  const [lastVisitRows, upcomingRows] = await Promise.all([
    db.booking.groupBy({
      by: ["customerId"],
      where: { customerId: { in: customerIds }, status: "COMPLETED" },
      _max: { endAt: true },
    }),
    db.booking.groupBy({
      by: ["customerId"],
      where: {
        customerId: { in: customerIds },
        status: "CONFIRMED",
        startAt: { gt: now },
      },
      _min: { startAt: true },
    }),
  ]);
  const lastVisitByCustomer = new Map(
    lastVisitRows.map((row) => [row.customerId, row._max.endAt]),
  );
  const hasUpcomingByCustomer = new Set(
    upcomingRows.map((row) => row.customerId),
  );

  return customers
    .filter((customer) => {
      const lastVisitAt = lastVisitByCustomer.get(customer.id);
      if (!lastVisitAt || lastVisitAt >= inactiveSince) return false;
      return !hasUpcomingByCustomer.has(customer.id);
    })
    .map((customer) => ({
      customerId: customer.id,
      organizationId: customer.organizationId,
    }));
}

/** Idempotência: só marcar após confirmação de envio (ver worker/index.ts). */
export async function markWinbackNudgeSent(customerId: string): Promise<void> {
  await db.customer.update({
    where: { id: customerId },
    data: { lastWinbackNudgeAt: new Date() },
  });
}

/**
 * Área de conta do próprio cliente — posse revalidada contra
 * expectedUserId, nunca assumida do caller (mesmo padrão de
 * updateCustomerProfile em customer-service.ts).
 */
export async function setMarketingConsent(
  customerId: string,
  expectedUserId: string,
  consent: boolean,
): Promise<void> {
  const existing = await db.customer.findUnique({ where: { id: customerId } });
  assertOwned(existing, "userId", expectedUserId, "Cliente não encontrado.");
  await db.customer.update({
    where: { id: customerId },
    data: { marketingConsentAt: consent ? new Date() : null },
  });
}

/**
 * Orquestrador da varredura diária (worker/index.ts, fila
 * "winback-maintenance"): lista orgs ativas e entra em cada uma via
 * runWithTenant — só segue se `winback.enabled`, nenhum tenant participa
 * sem ter ligado explicitamente. Loop N+1 entre tenants é aceitável na
 * escala atual (8-15 tenants ativos, ver docs/marketing/plan.md).
 */
export async function sweepWinbackCandidates(): Promise<WinbackCandidate[]> {
  const organizationIds = await listActiveOrganizationIds();
  const allCandidates: WinbackCandidate[] = [];
  for (const organizationId of organizationIds) {
    await runWithTenant(organizationId, async () => {
      const rules = await getResolvedRules();
      if (!rules.winback.enabled) return;
      const candidates = await listWinbackCandidates(rules.winback);
      allCandidates.push(...candidates);
    });
  }
  return allCandidates;
}

export type NotificationCustomer = {
  id: string;
  organizationId: string;
  email: string | null;
  locale: string | null;
  organization: { name: string; defaultLocale: string };
};

/**
 * Leitura pro worker (fora de qualquer tenant context) — mesmo padrão de
 * getBookingForNotification em booking-service.ts.
 */
export function getCustomerForWinbackNotification(
  customerId: string,
): Promise<NotificationCustomer | null> {
  return runWithPlatformScope(() =>
    db.customer.findUnique({
      where: { id: customerId },
      select: {
        id: true,
        organizationId: true,
        email: true,
        locale: true,
        organization: { select: { name: true, defaultLocale: true } },
      },
    }),
  );
}
