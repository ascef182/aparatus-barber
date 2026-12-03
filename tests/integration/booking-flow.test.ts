import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { runWithPlatformScope, runWithTenant } from "@/lib/tenant-context";
import {
  cancelBooking,
  createBooking,
  expireStaleHolds,
} from "@/lib/services/booking-service";
import { futureMondayAt, futureMondayISO } from "../helpers/future-date";
import { tenantTimeToUtc } from "@/lib/dates";
import { CURRENT_SETTINGS_VERSION } from "@/lib/rules/schemas";
import { isSlotConflictError } from "@/lib/services/slot-conflict";

const org = { id: randomUUID(), slug: `bkflow-${randomUUID().slice(0, 8)}` };
let locationId: string;
let staffId: string;
let onSiteServiceId: string;
let prepaidServiceId: string;
let depositServiceId: string;
let customerId: string;

beforeAll(async () => {
  await prisma.organization.create({ data: { id: org.id, name: "Booking Flow Org", slug: org.slug } });
  await runWithPlatformScope(async () => {
    const location = await db.location.create({
      data: { organizationId: org.id, name: "Filial", addressLine1: "Str 1", postalCode: "10115", city: "Berlin" },
    });
    locationId = location.id;
    const staff = await db.staff.create({
      data: { organizationId: org.id, locationId, displayName: "Ana" },
    });
    staffId = staff.id;

    const onSite = await db.service.create({
      data: { organizationId: org.id, name: "Corte", durationMinutes: 30, priceInCents: 3000, paymentMode: "ON_SITE" },
    });
    onSiteServiceId = onSite.id;
    const prepaid = await db.service.create({
      data: { organizationId: org.id, name: "Corte premium", durationMinutes: 30, priceInCents: 5000, paymentMode: "FULL_PREPAYMENT" },
    });
    prepaidServiceId = prepaid.id;
    // priceInCents=999 * depositPercent=33% = 329.67 cents cru — usado pra
    // provar que o arredondamento de depósito (Math.round, booking-service.ts)
    // nunca vaza fração de centavo pro banco.
    const deposit = await db.service.create({
      data: { organizationId: org.id, name: "Corte com sinal", durationMinutes: 30, priceInCents: 999, paymentMode: "DEPOSIT", depositPercent: 33 },
    });
    depositServiceId = deposit.id;
    await db.staffService.createMany({
      data: [
        { organizationId: org.id, staffId, serviceId: onSiteServiceId },
        { organizationId: org.id, staffId, serviceId: prepaidServiceId },
        { organizationId: org.id, staffId, serviceId: depositServiceId },
      ],
    });
    await db.staffWorkingHours.create({
      data: { organizationId: org.id, staffId, weekday: 1, startTime: "00:00", endTime: "23:59" },
    });

    const customer = await db.customer.create({
      data: { organizationId: org.id, name: "Cliente Teste", email: "cliente@example.com" },
    });
    customerId = customer.id;
  });
});

afterAll(async () => {
  // auditLog é append-only por design (UPDATE/DELETE revogados de
  // app_runtime na migração de RLS) -- as linhas somem com o container
  // efêmero do Testcontainers ao final da suíte.
  await runWithPlatformScope(async () => {
    await db.booking.deleteMany({ where: { organizationId: org.id } });
    await db.customer.deleteMany({ where: { organizationId: org.id } });
    await db.staffWorkingHours.deleteMany({ where: { organizationId: org.id } });
    await db.staffService.deleteMany({ where: { organizationId: org.id } });
    await db.service.deleteMany({ where: { organizationId: org.id } });
    await db.staff.deleteMany({ where: { organizationId: org.id } });
    await db.location.deleteMany({ where: { organizationId: org.id } });
  });
  await prisma.organization.delete({ where: { id: org.id } });
  await prisma.$disconnect();
});

// Segunda-feira (weekday=1) dentro da janela de antecedência, calculada em
// runtime — ver tests/helpers/future-date.ts para por que não pode ser literal.
const MONDAY = futureMondayISO();
function at(hour: number) {
  return futureMondayAt(hour, MONDAY);
}

describe("fluxo de booking", () => {
  test("booking com pagamento online cria hold PENDING_PAYMENT com expiresAt de 30min", async () => {
    const booking = await runWithTenant(org.id, () =>
      createBooking({
        serviceId: prepaidServiceId,
        staffId,
        startAt: at(9),
        customer: { name: "Guest A", email: "guesta@example.com" },
      }),
    );
    expect(booking.status).toBe("PENDING_PAYMENT");
    expect(booking.expiresAt).not.toBeNull();
    const diffMinutes = (booking.expiresAt!.getTime() - Date.now()) / 60_000;
    expect(diffMinutes).toBeGreaterThan(25);
    expect(diffMinutes).toBeLessThanOrEqual(30);
  });

  test("booking sem pagamento online confirma direto (CONFIRMED)", async () => {
    const booking = await runWithTenant(org.id, () =>
      createBooking({
        serviceId: onSiteServiceId,
        staffId,
        startAt: at(10),
        customer: { name: "Guest B", email: "guestb@example.com" },
      }),
    );
    expect(booking.status).toBe("CONFIRMED");
    expect(booking.expiresAt).toBeNull();
  });

  test("exclusion constraint: dois inserts concorrentes no mesmo slot -> um sucesso, um erro", async () => {
    const overlapping = {
      organizationId: org.id,
      locationId,
      staffId,
      serviceId: onSiteServiceId,
      customerId,
      startAt: at(14),
      endAt: at(15),
      status: "CONFIRMED" as const,
      priceInCents: 3000,
      paymentMode: "ON_SITE" as const,
      paymentStatus: "NONE" as const,
    };
    const results = await Promise.allSettled([
      runWithTenant(org.id, () => db.booking.create({ data: { ...overlapping } })),
      runWithTenant(org.id, () => db.booking.create({ data: { ...overlapping } })),
    ]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const error = (rejected[0] as PromiseRejectedResult).reason;
    // O Postgres recusa a perdedora de uma corrida de duas formas válidas, conforme o
    // tempo: violação de exclusão (23P01) ou deadlock (40P01). O teste antigo exigia só a
    // primeira e falhava de vez em quando. O que importa é: exatamente uma vence, e a
    // outra é recusada POR CONFLITO (não por um erro qualquer como queda de conexão).
    expect(isSlotConflictError(error), `erro inesperado: ${String(error.message)}`).toBe(true);
    // O que importa: só uma reserva ficou no slot.
    const persisted = await runWithPlatformScope(() =>
      db.booking.count({ where: { staffId, startAt: at(14), status: "CONFIRMED" } }),
    );
    expect(persisted).toBe(1);
  });

  test("createBooking concorrente no mesmo slot: um sucesso, um erro amigável (não a mensagem crua do Postgres)", async () => {
    const attempt = () =>
      runWithTenant(org.id, () =>
        createBooking({
          serviceId: onSiteServiceId,
          staffId,
          startAt: at(13),
          customer: { name: "Guest Race", email: "guestrace@example.com" },
        }),
      );
    const results = await Promise.allSettled([attempt(), attempt()]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const error = (rejected[0] as PromiseRejectedResult).reason;
    expect(String(error.message)).toBe("Este horário não está mais disponível.");
    expect(String(error.message)).not.toMatch(/exclusion constraint|deadlock/i);
  });

  test("estresse: 6 tentativas simultâneas no mesmo horário, em 5 rodadas: sempre uma vencedora e todas as outras com a mensagem amigável (nunca texto cru do Postgres)", async () => {
    // Horas 19 a 23: nenhum outro teste deste arquivo usa estas (as outras ocupam 9 a 18).
    for (const hour of [19, 20, 21, 22, 23]) {
      const results = await Promise.allSettled(
        Array.from({ length: 6 }, (_, n) =>
          runWithTenant(org.id, () =>
            createBooking({
              serviceId: onSiteServiceId,
              staffId,
              startAt: at(hour),
              customer: { name: `Guest Estresse ${hour}-${n}`, email: `estresse-${hour}-${n}@example.com` },
            }),
          ),
        ),
      );
      const winners = results.filter((r) => r.status === "fulfilled");
      const messages = results.filter((r): r is PromiseRejectedResult => r.status === "rejected").map((r) => String(r.reason.message));
      expect(winners, `hora ${hour}`).toHaveLength(1);
      expect([...new Set(messages)], `hora ${hour}`).toEqual(["Este horário não está mais disponível."]);
      expect(await runWithTenant(org.id, () => db.booking.count({ where: { startAt: at(hour), status: { not: "CANCELLED" } } })), `hora ${hour}`).toBe(1);
    }
  });

  // Dois inserts concorrentes que se sobrepõem às vezes não terminam em
  // violação de exclusion constraint: cada um já inseriu a sua tupla e espera
  // a transação do outro na checagem da constraint, e o Postgres aborta um
  // deles com "deadlock detected" (40P01). Medido: ~1-7% das corridas. Aqui o
  // deadlock é forçado de forma determinística com uma transação externa.
  test("createBooking que perde a corrida por deadlock na exclusion constraint recebe o erro amigável", async () => {
    const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
    const slot = { organizationId: org.id, locationId, staffId, serviceId: onSiteServiceId, customerId };
    const range = (fromMin: number, toMin: number) => ({
      startAt: new Date(at(12).getTime() + fromMin * 60_000),
      endAt: new Date(at(12).getTime() + toMin * 60_000),
    });
    const holdData = (r: ReturnType<typeof range>) => ({
      ...slot,
      ...r,
      status: "CONFIRMED" as const,
      priceInCents: 3000,
      paymentMode: "ON_SITE" as const,
      paymentStatus: "NONE" as const,
    });
    let attempt: Promise<unknown> | undefined;
    try {
      await owner
        .$transaction(
          async (tx) => {
            // Esta sessão demora mais pra checar deadlock: a vítima é sempre o createBooking.
            await tx.$executeRawUnsafe("SET LOCAL deadlock_timeout = '20s'");
            // 1) [12:15, 12:45) sem commit: invisível pra pré-checagem de disponibilidade.
            await tx.booking.create({ data: holdData(range(15, 45)) });
            // 2) createBooking([12:00, 12:30)) insere e espera esta transação na checagem.
            attempt = runWithTenant(org.id, () =>
              createBooking({
                serviceId: onSiteServiceId,
                staffId,
                startAt: at(12),
                customer: { name: "Guest Deadlock", email: "guestdeadlock@example.com" },
              }),
            );
            attempt.catch(() => {});
            const deadline = Date.now() + 15_000;
            for (;;) {
              const [{ waiting }] = await owner.$queryRaw<{ waiting: number }[]>`
                SELECT count(*)::int AS waiting FROM pg_stat_activity
                WHERE wait_event_type = 'Lock' AND query ILIKE 'INSERT INTO%booking%'`;
              if (waiting > 0) break;
              if (Date.now() > deadline) throw new Error("createBooking nunca chegou a esperar o lock");
              await new Promise((r) => setTimeout(r, 25));
            }
            // 3) [11:45, 12:05) sobrepõe só o createBooking: espera ele -> ciclo -> deadlock.
            await tx.booking.create({ data: holdData(range(-15, 5)) });
            throw new Error("rollback");
          },
          { timeout: 30_000 },
        )
        .catch((error: Error) => {
          if (error.message !== "rollback") throw error;
        });
      await expect(attempt).rejects.toThrow("Este horário não está mais disponível.");
    } finally {
      await owner.$disconnect();
    }
  });

  test("reserva DASHBOARD (walk-in) confirma direto mesmo para serviço de pré-pagamento", async () => {
    const booking = await runWithTenant(org.id, () =>
      createBooking({
        serviceId: prepaidServiceId,
        staffId,
        startAt: at(17),
        customer: { name: "Walk-in", phone: "+4915112345" },
        source: "DASHBOARD",
      }),
    );
    expect(booking.status).toBe("CONFIRMED");
    expect(booking.paymentStatus).toBe("NONE");
    expect(booking.source).toBe("DASHBOARD");
  });

  test("expireStaleHolds cancela hold expirado e libera o slot", async () => {
    const booking = await runWithTenant(org.id, () =>
      db.booking.create({
        data: {
          organizationId: org.id,
          locationId,
          staffId,
          serviceId: prepaidServiceId,
          customerId,
          startAt: at(16),
          endAt: new Date(at(16).getTime() + 30 * 60_000),
          status: "PENDING_PAYMENT",
          priceInCents: 5000,
          paymentMode: "FULL_PREPAYMENT",
          paymentStatus: "PENDING",
          expiresAt: new Date(Date.now() - 60_000),
        },
      }),
    );
    const expiredIds = await expireStaleHolds();
    expect(expiredIds).toContain(booking.id);
    const reloaded = await runWithPlatformScope(() => db.booking.findUniqueOrThrow({ where: { id: booking.id } }));
    expect(reloaded.status).toBe("CANCELLED");
  });

  test("cancelamento dentro do prazo gratuito não gera taxa", async () => {
    const booking = await runWithTenant(org.id, () =>
      db.booking.create({
        data: {
          organizationId: org.id,
          locationId,
          staffId,
          serviceId: onSiteServiceId,
          customerId,
          startAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
          endAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000 + 30 * 60 * 1000),
          status: "CONFIRMED",
          priceInCents: 3000,
          paymentMode: "ON_SITE",
          paymentStatus: "NONE",
        },
      }),
    );
    const cancelled = await runWithTenant(org.id, () => cancelBooking(booking.id));
    expect(cancelled.cancellationFeeInCents).toBe(0);
  });

  /**
   * Regras são append-only e a vigente é a mais recente: grava a regra, roda e,
   * no fim, grava de novo a regra padrão (taxa 0), para os outros testes do
   * arquivo, que dependem do padrão, não serem afetados.
   */
  async function withCancellationRule(cancellation: { feeType: "PERCENT" | "FIXED"; feeValue: number }, work: () => Promise<void>) {
    const save = (rule: { feeType: "PERCENT" | "FIXED"; feeValue: number }) =>
      runWithTenant(org.id, () =>
        db.tenantSettings.create({
          data: { organizationId: org.id, scope: "ORGANIZATION", version: CURRENT_SETTINGS_VERSION, createdBy: "test", data: { cancellation: { freeUntilHoursBefore: 24, ...rule } } },
        }),
      );
    await save(cancellation);
    try {
      await work();
    } finally {
      await save({ feeType: "PERCENT", feeValue: 0 });
    }
  }

  const bookingIn = (hours: number) =>
    runWithTenant(org.id, () =>
      db.booking.create({
        data: {
          organizationId: org.id, locationId, staffId, serviceId: onSiteServiceId, customerId,
          startAt: new Date(Date.now() + hours * 60 * 60 * 1000),
          endAt: new Date(Date.now() + (hours + 0.5) * 60 * 60 * 1000),
          status: "CONFIRMED", priceInCents: 3000, paymentMode: "ON_SITE", paymentStatus: "NONE",
        },
      }),
    );

  test("cancelamento dentro das 24h aplica a taxa PERCENTUAL do tenant sobre o preço (50% de R$ 30,00 = R$ 15,00)", async () => {
    await withCancellationRule({ feeType: "PERCENT", feeValue: 50 }, async () => {
      const booking = await bookingIn(2);
      const cancelled = await runWithTenant(org.id, () => cancelBooking(booking.id));
      expect(cancelled.cancellationFeeInCents).toBe(1500);
      expect(cancelled.status).toBe("CANCELLED");
    });
  });

  test("cancelamento dentro das 24h aplica a taxa FIXA do tenant (R$ 7,00), e nunca mais que o preço", async () => {
    await withCancellationRule({ feeType: "FIXED", feeValue: 700 }, async () => {
      const booking = await bookingIn(3);
      expect((await runWithTenant(org.id, () => cancelBooking(booking.id))).cancellationFeeInCents).toBe(700);
    });
    await withCancellationRule({ feeType: "FIXED", feeValue: 999_999 }, async () => {
      const booking = await bookingIn(4);
      expect((await runWithTenant(org.id, () => cancelBooking(booking.id))).cancellationFeeInCents).toBe(3000);
    });
  });

  test("com a regra padrão (taxa 0) cancelar dentro das 24h não cobra nada", async () => {
    const booking = await bookingIn(5);
    expect((await runWithTenant(org.id, () => cancelBooking(booking.id))).cancellationFeeInCents).toBe(0);
  });

  test("cancelamento de booking já iniciado é rejeitado", async () => {
    const booking = await runWithTenant(org.id, () =>
      db.booking.create({
        data: {
          organizationId: org.id,
          locationId,
          staffId,
          serviceId: onSiteServiceId,
          customerId,
          startAt: new Date(Date.now() - 60_000),
          endAt: new Date(Date.now() + 30 * 60 * 1000),
          status: "CONFIRMED",
          priceInCents: 3000,
          paymentMode: "ON_SITE",
          paymentStatus: "NONE",
        },
      }),
    );
    await expect(runWithTenant(org.id, () => cancelBooking(booking.id))).rejects.toThrow();
  });

  test("createBooking e cancelBooking gravam AuditLog (BOOKING_CREATED / BOOKING_CANCELLED)", async () => {
    const booking = await runWithTenant(org.id, () =>
      createBooking({
        serviceId: onSiteServiceId,
        staffId,
        startAt: at(11),
        customer: { name: "Guest Audit", email: "guestaudit@example.com" },
      }),
    );
    const createdLog = await runWithPlatformScope(() =>
      db.auditLog.findFirst({
        where: { organizationId: org.id, action: "BOOKING_CREATED", entityId: booking.id },
      }),
    );
    expect(createdLog).not.toBeNull();

    await runWithTenant(org.id, () => cancelBooking(booking.id, "staff-user-1"));
    const cancelledLog = await runWithPlatformScope(() =>
      db.auditLog.findFirst({
        where: { organizationId: org.id, action: "BOOKING_CANCELLED", entityId: booking.id },
      }),
    );
    expect(cancelledLog).not.toBeNull();
    expect(cancelledLog?.actorId).toBe("staff-user-1");
  });
});

/**
 * Sprint 8 (hardening) — achado real do E2E de reserva (tests/e2e/
 * guest-booking-payment.spec.ts): rodando o teste depois das 21h no
 * timezone local (America/Sao_Paulo, default do schema desde a
 * migração de mercado BR), toda reserva do "primeiro horário
 * disponível hoje" era rejeitada como "horário indisponível" — mesmo
 * escolhendo um slot que a própria UI acabou de oferecer.
 *
 * Causa: createBooking revalida a disponibilidade calculando
 * `dateISO` com `input.startAt.toISOString().slice(0, 10)` — a data
 * civil em UTC do instante, não a data civil no timezone do tenant.
 * América/Sao_Paulo é UTC-3: qualquer horário entre 21:00 e 23:59
 * local já é o dia SEGUINTE em UTC. getAvailableSlots(dateISO: "dia
 * errado") calcula os slots do dia errado inteiro — nenhum bate com o
 * instante escolhido, e a reserva é sempre rejeitada. Não é só um bug
 * de UX chato: é o caminho de CRIAÇÃO de reserva rejeitando reservas
 * legítimas, no fuso do mercado que o produto acabou de adotar como
 * default, bem no horário em que mais gente reserva coisas pra mais
 * tarde/amanhã de manhã.
 *
 * tests/helpers/future-date.ts's `at(hour)` deliberadamente evita essa
 * janela (comentário lá: horas UTC 8-17 "sem atravessar a fronteira do
 * dia do tenant") — mas o comentário ainda cita Europe/Berlin, o
 * timezone antigo antes da migração EU->BR; o range "seguro" nunca foi
 * revisado pro novo default e por isso nenhum teste existente pegou
 * isso.
 */
describe("createBooking — data civil do tenant, não UTC, na revalidação de disponibilidade", () => {
  test("reserva às 22h no timezone do tenant (America/Sao_Paulo) é aceita, mesmo cruzando a data em UTC", async () => {
    const monday = futureMondayISO();
    // 22:00 em São Paulo (UTC-3) = 01:00 UTC do dia seguinte — exatamente
    // a janela que expõe o bug (staffWorkingHours cobre 00:00-23:59 de
    // segunda, seedado no beforeAll acima).
    const startAt = tenantTimeToUtc(monday, "22:00", "America/Sao_Paulo");

    const booking = await runWithTenant(org.id, () =>
      createBooking({
        serviceId: onSiteServiceId,
        staffId,
        startAt,
        customer: { name: "Cliente Noturno", email: "noturno@example.com" },
      }),
    );

    expect(booking.startAt.getTime()).toBe(startAt.getTime());
  });
});

/**
 * Sprint 3 (hardening), Seção 20 — invariantes de dinheiro: nunca vazar
 * fração de centavo (dinheiro em integer cents, nunca float), nunca gerar
 * um valor cobrável negativo ou maior que o preço do serviço.
 */
describe("invariantes de dinheiro — depósito", () => {
  test("depósito de 33% sobre R$9,99 (999 cents) arredonda pra um inteiro (330), nunca fração de centavo", async () => {
    const booking = await runWithTenant(org.id, () =>
      createBooking({
        serviceId: depositServiceId,
        staffId,
        startAt: at(18),
        customer: { name: "Cliente Depósito", email: "deposito@example.com" },
      }),
    );
    // 999 * 33 / 100 = 329.67 -> Math.round -> 330
    expect(booking.onlinePaymentAmountInCents).toBe(330);
    expect(Number.isInteger(booking.onlinePaymentAmountInCents)).toBe(true);
    // Nunca cobrar mais do que o preço cheio do serviço.
    expect(booking.onlinePaymentAmountInCents).toBeLessThanOrEqual(booking.priceInCents);
    expect(booking.onlinePaymentAmountInCents).toBeGreaterThan(0);
  });
});
