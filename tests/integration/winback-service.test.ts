import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { runWithPlatformScope, runWithTenant } from "@/lib/tenant-context";
import {
  listWinbackCandidates,
  markWinbackNudgeSent,
  setMarketingConsent,
} from "@/lib/services/winback-service";
import type { ResolvedRules } from "@/lib/rules/schemas";

/**
 * listWinbackCandidates é fail-closed por construção (consentimento nulo
 * nunca entra no `where`, não é filtrado depois) e respeita cooldown/
 * próximo agendamento — cobertura nova, sem teste prévio.
 */

const org = { id: randomUUID(), slug: `winback-${randomUUID().slice(0, 8)}` };
const winbackRules: ResolvedRules["winback"] = {
  enabled: true,
  inactivityThresholdDays: 60,
  cooldownDays: 90,
};

let locationId: string;
let staffId: string;
let serviceId: string;
let customerEligible: string; // consentiu, inativo há 90 dias, sem próximo horário
let customerNoConsent: string; // idêntico ao elegível, mas sem marketingConsentAt
let customerInCooldown: string; // consentiu, inativo, mas já recebeu lembrete há 10 dias
let customerHasUpcoming: string; // consentiu, inativo, mas tem reserva futura confirmada
let customerOwnerUserId: string;

beforeAll(async () => {
  await prisma.organization.create({ data: { id: org.id, name: "Winback Org", slug: org.slug } });
  await runWithPlatformScope(async () => {
    const location = await db.location.create({
      data: { organizationId: org.id, name: "Filial", addressLine1: "Str 1", postalCode: "10115", city: "Berlin" },
    });
    locationId = location.id;
    const staff = await db.staff.create({ data: { organizationId: org.id, locationId, displayName: "Ana" } });
    staffId = staff.id;
    const service = await db.service.create({
      data: { organizationId: org.id, name: "Corte", durationMinutes: 30, priceInCents: 3000, currency: "EUR" },
    });
    serviceId = service.id;

    const past = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000);
    const future = (daysAhead: number) => new Date(Date.now() + daysAhead * 86_400_000);

    customerOwnerUserId = randomUUID();
    customerEligible = (
      await db.customer.create({
        data: { organizationId: org.id, name: "Cliente elegível", marketingConsentAt: past(400), userId: customerOwnerUserId },
      })
    ).id;
    customerNoConsent = (
      await db.customer.create({ data: { organizationId: org.id, name: "Cliente sem consentimento" } })
    ).id;
    customerInCooldown = (
      await db.customer.create({
        data: { organizationId: org.id, name: "Cliente em cooldown", marketingConsentAt: past(400), lastWinbackNudgeAt: past(10) },
      })
    ).id;
    customerHasUpcoming = (
      await db.customer.create({
        data: { organizationId: org.id, name: "Cliente com horário futuro", marketingConsentAt: past(400) },
      })
    ).id;

    // Todos os 4 clientes tiveram a última visita há 90 dias (> threshold de 60).
    for (const customerId of [customerEligible, customerNoConsent, customerInCooldown, customerHasUpcoming]) {
      await db.booking.create({
        data: {
          organizationId: org.id, locationId, staffId, serviceId, customerId,
          startAt: past(90), endAt: past(90), status: "COMPLETED", priceInCents: 3000, paymentMode: "ON_SITE",
        },
      });
    }

    // Só customerHasUpcoming tem uma reserva futura confirmada.
    await db.booking.create({
      data: {
        organizationId: org.id, locationId, staffId, serviceId, customerId: customerHasUpcoming,
        startAt: future(5), endAt: future(5), status: "CONFIRMED", priceInCents: 3000, paymentMode: "ON_SITE",
      },
    });
  });
});

afterAll(async () => {
  await runWithPlatformScope(async () => {
    await db.booking.deleteMany({ where: { organizationId: org.id } });
    await db.customer.deleteMany({ where: { organizationId: org.id } });
    await db.staff.deleteMany({ where: { organizationId: org.id } });
    await db.location.deleteMany({ where: { organizationId: org.id } });
  });
  await prisma.organization.delete({ where: { id: org.id } });
  await prisma.$disconnect();
});

describe("listWinbackCandidates", () => {
  test("só o cliente com consentimento, inativo e sem horário futuro é candidato", async () => {
    const candidates = await runWithTenant(org.id, () => listWinbackCandidates(winbackRules));
    const ids = candidates.map((c) => c.customerId);

    expect(ids).toContain(customerEligible);
    expect(ids).not.toContain(customerNoConsent);
    expect(ids).not.toContain(customerInCooldown);
    expect(ids).not.toContain(customerHasUpcoming);
  });

  test("sem marketingConsentAt nunca é candidato, mesmo com todas as outras condições batendo", async () => {
    // Confirma que é a ausência do campo (não um filtro posterior) que exclui —
    // customerNoConsent tem a mesma última visita e nenhum horário futuro.
    const candidates = await runWithTenant(org.id, () => listWinbackCandidates(winbackRules));
    expect(candidates.some((c) => c.customerId === customerNoConsent)).toBe(false);
  });
});

describe("markWinbackNudgeSent", () => {
  test("é idempotente — chamar duas vezes só atualiza o timestamp, não lança erro", async () => {
    await runWithTenant(org.id, () => markWinbackNudgeSent(customerEligible));
    const first = await runWithPlatformScope(() =>
      db.customer.findUniqueOrThrow({ where: { id: customerEligible } }),
    );
    expect(first.lastWinbackNudgeAt).not.toBeNull();

    await runWithTenant(org.id, () => markWinbackNudgeSent(customerEligible));
    const second = await runWithPlatformScope(() =>
      db.customer.findUniqueOrThrow({ where: { id: customerEligible } }),
    );
    expect(second.lastWinbackNudgeAt!.getTime()).toBeGreaterThanOrEqual(first.lastWinbackNudgeAt!.getTime());

    // Volta a ficar fora do cooldown pros outros testes deste arquivo.
    await runWithPlatformScope(() =>
      db.customer.update({ where: { id: customerEligible }, data: { lastWinbackNudgeAt: null } }),
    );
  });
});

describe("setMarketingConsent", () => {
  test("rejeita quando o customer não tem userId vinculado (nunca compara contra null como se fosse dono)", async () => {
    // customerNoConsent foi criado sem userId — assertOwned deve rejeitar
    // qualquer expectedOwnerId, nunca tratar "sem dono" como "qualquer um é dono".
    await expect(
      runWithTenant(org.id, () => setMarketingConsent(customerNoConsent, customerOwnerUserId, true)),
    ).rejects.toThrow("Cliente não encontrado.");

    const afterAttempt = await runWithPlatformScope(() =>
      db.customer.findUniqueOrThrow({ where: { id: customerNoConsent } }),
    );
    expect(afterAttempt.marketingConsentAt).toBeNull();
  });

  test("rejeita quando o userId esperado não é o dono do registro", async () => {
    await expect(
      runWithTenant(org.id, () => setMarketingConsent(customerEligible, randomUUID(), false)),
    ).rejects.toThrow("Cliente não encontrado.");

    const unchanged = await runWithPlatformScope(() =>
      db.customer.findUniqueOrThrow({ where: { id: customerEligible } }),
    );
    expect(unchanged.marketingConsentAt).not.toBeNull();
  });

  test("dono correto consegue desligar o próprio consentimento", async () => {
    await runWithTenant(org.id, () => setMarketingConsent(customerEligible, customerOwnerUserId, false));
    const after = await runWithPlatformScope(() =>
      db.customer.findUniqueOrThrow({ where: { id: customerEligible } }),
    );
    expect(after.marketingConsentAt).toBeNull();

    // Restaura pro estado esperado pelos testes de listWinbackCandidates acima
    // (este describe roda depois, mas evita acoplar ordem de execução).
    await runWithPlatformScope(() =>
      db.customer.update({ where: { id: customerEligible }, data: { marketingConsentAt: new Date(Date.now() - 400 * 86_400_000) } }),
    );
  });
});
