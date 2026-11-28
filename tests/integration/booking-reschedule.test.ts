import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";

/**
 * Fila BullMQ em memória: deduplica por jobId igual ao BullMQ real (um add
 * com jobId já existente é ignorado). É o que permite provar que uma segunda
 * remarcação não é engolida pelo dedupe e que o lembrete antigo sai da fila.
 */
const mocks = vi.hoisted(() => {
  type FakeJob = { name: string; data: Record<string, unknown>; opts: { delay?: number; jobId?: string } };
  let barrier: { arrive: () => void; promise: Promise<void> } | null = null;
  return {
    jobs: new Map<string, FakeJob>(),
    jobCounter: 0,
    getBarrier: () => barrier,
    setBarrier: (b: typeof barrier) => {
      barrier = b;
    },
    waitlistFails: false,
    rescheduleAuditFails: false,
  };
});

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("bullmq", async (importOriginal) => {
  const mod = await importOriginal<typeof import("bullmq")>();
  class FakeQueue {
    constructor(readonly name: string) {}
    on() {
      return this;
    }
    async add(name: string, data: Record<string, unknown>, opts: { delay?: number; jobId?: string } = {}) {
      mocks.jobCounter += 1;
      const key = `${this.name}:${opts.jobId ?? `auto-${mocks.jobCounter}`}`;
      if (!mocks.jobs.has(key)) mocks.jobs.set(key, { name, data, opts });
    }
    async getJob(id: string) {
      const key = `${this.name}:${id}`;
      const job = mocks.jobs.get(key);
      if (!job) return undefined;
      return { ...job, id, remove: async () => void mocks.jobs.delete(key) };
    }
  }
  return { ...mod, Queue: FakeQueue };
});
// Barreira opcional depois da leitura/checagem de slot: as duas remarcações
// concorrentes leem o MESMO estado antes de qualquer uma gravar, então o
// resultado não depende de agendamento do event loop.
vi.mock("@/lib/scheduling/availability", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/scheduling/availability")>();
  return {
    ...mod,
    getAvailableSlots: async (query: Parameters<typeof mod.getAvailableSlots>[0]) => {
      const slots = await mod.getAvailableSlots(query);
      const barrier = mocks.getBarrier();
      if (barrier) {
        barrier.arrive();
        await barrier.promise;
      }
      return slots;
    },
  };
});
vi.mock("@/lib/services/audit-service", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/services/audit-service")>();
  return {
    ...mod,
    logAuditEvent: async (...args: Parameters<typeof mod.logAuditEvent>) => {
      if (mocks.rescheduleAuditFails && args[0].action === "BOOKING_RESCHEDULED") {
        throw new Error("audit insert failed");
      }
      return mod.logAuditEvent(...args);
    },
  };
});
vi.mock("@/lib/services/waitlist-service", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/services/waitlist-service")>();
  return {
    ...mod,
    notifyMatchingWaitlistEntries: async (...args: Parameters<typeof mod.notifyMatchingWaitlistEntries>) => {
      if (mocks.waitlistFails) throw new Error("waitlist down");
      return mod.notifyMatchingWaitlistEntries(...args);
    },
  };
});

import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { runWithPlatformScope, runWithTenant } from "@/lib/tenant-context";
import { saveRules } from "@/lib/services/settings-service";
import { defaultRules } from "@/lib/rules/schemas";
import { createBooking } from "@/lib/services/booking-service";
import {
  rescheduleBooking,
  rescheduleBookingForCustomer,
} from "@/lib/services/booking-reschedule-service";
import { futureMondayAt, futureMondayISO } from "../helpers/future-date";

const SLOT_TAKEN = "Este horário não está mais disponível.";
const suffix = randomUUID().slice(0, 8);
const org = { id: randomUUID(), slug: `resched-${suffix}` };
const customerUserId = randomUUID();
const staffUserId = randomUUID();
let locationId: string;
let staffId: string;
let serviceId: string;
let waitlistServiceId: string;
let customerId: string;

const MONDAY = futureMondayISO();
const NEXT_MONDAY = new Date(Date.parse(`${MONDAY}T00:00:00.000Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
const TUESDAY = new Date(Date.parse(`${MONDAY}T00:00:00.000Z`) + 86_400_000).toISOString().slice(0, 10);
function at(hour: number, minute = 0, dateISO = MONDAY) {
  const base = futureMondayAt(hour, dateISO);
  return new Date(base.getTime() + minute * 60_000);
}

/** Duração 30 + buffer depois 15: endAt = startAt + 45min. */
const TOTAL_MINUTES = 45;

async function seedBooking(opts: {
  startAt: Date;
  status?: "CONFIRMED" | "PENDING" | "COMPLETED" | "CANCELLED" | "PENDING_PAYMENT";
  service?: string;
  paid?: boolean;
  rescheduleCount?: number;
}) {
  return runWithPlatformScope(() =>
    db.booking.create({
      data: {
        organizationId: org.id,
        locationId,
        staffId,
        serviceId: opts.service ?? serviceId,
        customerId,
        startAt: opts.startAt,
        endAt: new Date(opts.startAt.getTime() + TOTAL_MINUTES * 60_000),
        status: opts.status ?? "CONFIRMED",
        priceInCents: 6000,
        rescheduleCount: opts.rescheduleCount ?? 0,
        ...(opts.paid
          ? {
              paymentMode: "DEPOSIT" as const,
              paymentStatus: "PAID" as const,
              onlinePaymentAmountInCents: 3000,
              paymentReceivedInCents: 3000,
              paidAt: new Date(),
              cancellationFeeInCents: 0,
              stripePaymentIntentId: `pi_${randomUUID().replaceAll("-", "")}`,
              stripeCheckoutSessionId: `cs_${randomUUID().replaceAll("-", "")}`,
            }
          : {}),
      },
    }),
  );
}

function reschedule(bookingId: string, newStartAt: Date, actor: "customer" | "staff" = "staff") {
  return runWithTenant(org.id, () =>
    rescheduleBooking({ bookingId, newStartAt, actor, actorUserId: actor === "staff" ? staffUserId : customerUserId }),
  );
}

function getBooking(id: string) {
  return runWithPlatformScope(() => db.booking.findUniqueOrThrow({ where: { id } }));
}

function jobsFor(bookingId: string) {
  return [...mocks.jobs.entries()]
    .filter(([, job]) => job.data.bookingId === bookingId)
    .map(([key, job]) => ({ key: key.replace(/^booking-notifications:/, ""), ...job }));
}

function createBarrier(size: number) {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Rede de segurança: se uma das chamadas falhar antes da barreira, a outra
  // não fica presa até o timeout do teste.
  const timer = setTimeout(release, 10_000);
  let arrived = 0;
  return {
    promise,
    arrive() {
      arrived += 1;
      if (arrived >= size) {
        clearTimeout(timer);
        release();
      }
    },
  };
}

beforeAll(async () => {
  await prisma.organization.create({ data: { id: org.id, name: "Resched Org", slug: org.slug } });
  await prisma.user.createMany({
    data: [
      { id: customerUserId, name: "Cliente", email: `${customerUserId}@example.com` },
      { id: staffUserId, name: "Staff", email: `${staffUserId}@example.com` },
    ],
  });
  await runWithTenant(org.id, () => saveRules(defaultRules(), "test"));
  await runWithPlatformScope(async () => {
    locationId = (
      await db.location.create({
        data: { organizationId: org.id, name: "Filial", addressLine1: "Rua 1", postalCode: "00000", city: "SP" },
      })
    ).id;
    staffId = (await db.staff.create({ data: { organizationId: org.id, locationId, displayName: "Ana" } })).id;
    serviceId = (
      await db.service.create({
        data: { organizationId: org.id, name: "Corte", durationMinutes: 30, bufferAfterMinutes: 15, priceInCents: 6000, paymentMode: "ON_SITE" },
      })
    ).id;
    waitlistServiceId = (
      await db.service.create({
        data: { organizationId: org.id, name: "Barba", durationMinutes: 30, bufferAfterMinutes: 15, priceInCents: 4000, paymentMode: "ON_SITE" },
      })
    ).id;
    await db.staffService.createMany({
      data: [
        { organizationId: org.id, staffId, serviceId },
        { organizationId: org.id, staffId, serviceId: waitlistServiceId },
      ],
    });
    // Só segunda-feira: terça fica fora do expediente.
    await db.staffWorkingHours.create({
      data: { organizationId: org.id, staffId, weekday: 1, startTime: "00:00", endTime: "23:59" },
    });
    customerId = (
      await db.customer.create({
        data: { organizationId: org.id, name: "Cliente", email: `${customerUserId}@example.com`, userId: customerUserId },
      })
    ).id;
  });
});

afterAll(async () => {
  const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    await owner.tenantSettings.deleteMany({ where: { organizationId: org.id } });
    await owner.auditLog.deleteMany({ where: { organizationId: org.id } });
  } finally {
    await owner.$disconnect();
  }
  await runWithPlatformScope(async () => {
    await db.waitlistEntry.deleteMany({ where: { organizationId: org.id } });
    await db.booking.deleteMany({ where: { organizationId: org.id } });
    await db.customer.deleteMany({ where: { organizationId: org.id } });
    await db.staffWorkingHours.deleteMany({ where: { organizationId: org.id } });
    await db.staffService.deleteMany({ where: { organizationId: org.id } });
    await db.service.deleteMany({ where: { organizationId: org.id } });
    await db.staff.deleteMany({ where: { organizationId: org.id } });
    await db.location.deleteMany({ where: { organizationId: org.id } });
  });
  await prisma.user.deleteMany({ where: { id: { in: [customerUserId, staffUserId] } } });
  await prisma.organization.deleteMany({ where: { id: org.id } });
  await prisma.$disconnect();
});

beforeEach(() => {
  mocks.jobs.clear();
  mocks.setBarrier(null);
  mocks.waitlistFails = false;
  mocks.rescheduleAuditFails = false;
});
afterEach(() => vi.clearAllMocks());

describe("rescheduleBooking: atomicidade", () => {
  test("audit falha: a remarcação inteira é desfeita (nada gravado que responda erro)", async () => {
    const booking = await seedBooking({ startAt: at(6) });
    mocks.rescheduleAuditFails = true;
    await expect(reschedule(booking.id, at(6, 45, NEXT_MONDAY))).rejects.toThrow("audit insert failed");
    const after = await getBooking(booking.id);
    expect(after.startAt).toEqual(booking.startAt);
    expect(after.rescheduleCount).toBe(0);
    expect(after.originalStartAt).toBeNull();
    expect(jobsFor(booking.id)).toHaveLength(0);
  });

  test("audit ok: grava a remarcação e o BOOKING_RESCHEDULED juntos, com org e ator", async () => {
    const booking = await seedBooking({ startAt: at(5) });
    const moved = await reschedule(booking.id, at(5, 45, NEXT_MONDAY));
    expect(moved.rescheduleCount).toBe(1);
    const audits = await runWithPlatformScope(() =>
      db.auditLog.findMany({ where: { action: "BOOKING_RESCHEDULED", entityId: booking.id } }),
    );
    expect(audits).toHaveLength(1);
    expect(audits[0].organizationId).toBe(org.id);
    expect(audits[0].actorId).toBe(staffUserId);
  });
});

describe("rescheduleBooking", () => {
  test("move a reserva para um slot livre: startAt/endAt com buffers, contador, originalStartAt, notificação e audit", async () => {
    const booking = await seedBooking({ startAt: at(8) });
    const target = at(9);

    const updated = await reschedule(booking.id, target, "customer");

    expect(updated.startAt.toISOString()).toBe(target.toISOString());
    expect(updated.endAt.toISOString()).toBe(new Date(target.getTime() + TOTAL_MINUTES * 60_000).toISOString());
    expect(updated.rescheduleCount).toBe(1);
    expect(updated.originalStartAt?.toISOString()).toBe(at(8).toISOString());
    expect(updated.staffId).toBe(booking.staffId);
    expect(updated.serviceId).toBe(booking.serviceId);

    const keys = jobsFor(booking.id).map((j) => j.key);
    expect(keys).toContain(`rescheduled-${booking.id}-r1`);
    expect(keys).toContain(`reminder-${booking.id}-r1`);

    const audit = await runWithPlatformScope(() =>
      db.auditLog.findMany({ where: { action: "BOOKING_RESCHEDULED", entityId: booking.id } }),
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]?.actorId).toBe(customerUserId);
    expect(audit[0]?.organizationId).toBe(org.id);
    expect(audit[0]?.metadata).toEqual({ from: at(8).toISOString(), to: target.toISOString() });
  });

  test("10:00 para 10:15 (sobrepõe o próprio horário antigo) funciona", async () => {
    const booking = await seedBooking({ startAt: at(10) });
    const updated = await reschedule(booking.id, at(10, 15));
    expect(updated.startAt.toISOString()).toBe(at(10, 15).toISOString());
    expect(updated.endAt.toISOString()).toBe(at(11).toISOString());
  });

  test("originalStartAt é gravado só na primeira remarcação", async () => {
    const booking = await seedBooking({ startAt: at(12) });
    await reschedule(booking.id, at(12, 30));
    const second = await reschedule(booking.id, at(13, 30));
    expect(second.rescheduleCount).toBe(2);
    expect(second.originalStartAt?.toISOString()).toBe(at(12).toISOString());
  });

  test("lembrete: o antigo sai da fila, o novo usa o novo delay, e a 2ª remarcação não é deduplicada", async () => {
    const booking = await runWithTenant(org.id, () =>
      createBooking({
        serviceId,
        staffId,
        startAt: at(14, 0, NEXT_MONDAY),
        customer: { name: "Guest", email: `guest-${suffix}@example.com` },
      }),
    );
    expect(jobsFor(booking.id).map((j) => j.key)).toContain(`reminder-${booking.id}-r0`);

    const first = at(15, 0, NEXT_MONDAY);
    const before = Date.now();
    await reschedule(booking.id, first);
    let jobs = jobsFor(booking.id);
    expect(jobs.map((j) => j.key)).not.toContain(`reminder-${booking.id}-r0`);
    const reminder1 = jobs.find((j) => j.key === `reminder-${booking.id}-r1`);
    expect(reminder1?.data).toMatchObject({ type: "reminder", startAt: first.toISOString(), revision: 1 });
    const expected1 = first.getTime() - before - 24 * 3_600_000;
    expect(reminder1?.opts.delay).toBeGreaterThan(expected1 - 5_000);
    expect(reminder1?.opts.delay).toBeLessThanOrEqual(expected1);
    expect(jobs.find((j) => j.key === `rescheduled-${booking.id}-r1`)?.data).toMatchObject({
      type: "rescheduled",
      startAt: first.toISOString(),
    });

    const second = at(16, 0, NEXT_MONDAY);
    await reschedule(booking.id, second);
    jobs = jobsFor(booking.id);
    const keys = jobs.map((j) => j.key);
    expect(keys).not.toContain(`reminder-${booking.id}-r1`);
    expect(keys).toContain(`reminder-${booking.id}-r2`);
    expect(keys).toContain(`rescheduled-${booking.id}-r2`);
    expect(jobs.find((j) => j.key === `reminder-${booking.id}-r2`)?.data.startAt).toBe(second.toISOString());
  });

  test("duas remarcações concorrentes da mesma reserva: exatamente uma vence, a outra recebe SLOT_TAKEN", async () => {
    const booking = await seedBooking({ startAt: at(8, 0, NEXT_MONDAY) });
    mocks.setBarrier(createBarrier(2));

    const results = await Promise.allSettled([
      reschedule(booking.id, at(9, 0, NEXT_MONDAY)),
      reschedule(booking.id, at(9, 0, NEXT_MONDAY)),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect((rejected[0]?.reason as Error).message).toBe(SLOT_TAKEN);
    expect((await getBooking(booking.id)).rescheduleCount).toBe(1);
  });

  test("duas reservas diferentes remarcadas ao mesmo tempo para o mesmo slot: o banco decide, sem vazar erro cru", async () => {
    const a = await seedBooking({ startAt: at(10, 0, NEXT_MONDAY) });
    const b = await seedBooking({ startAt: at(11, 0, NEXT_MONDAY) });
    mocks.setBarrier(createBarrier(2));

    const results = await Promise.allSettled([
      reschedule(a.id, at(12, 0, NEXT_MONDAY)),
      reschedule(b.id, at(12, 0, NEXT_MONDAY)),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect((rejected[0]?.reason as Error).message).toBe(SLOT_TAKEN);
  });

  test("terceira remarcação pelo cliente é recusada pelo limite", async () => {
    const booking = await seedBooking({ startAt: at(17) });
    await runWithTenant(org.id, () => rescheduleBookingForCustomer(booking.id, customerId, at(17, 15), customerUserId));
    await runWithTenant(org.id, () => rescheduleBookingForCustomer(booking.id, customerId, at(17, 30), customerUserId));
    await expect(
      runWithTenant(org.id, () => rescheduleBookingForCustomer(booking.id, customerId, at(16), customerUserId)),
    ).rejects.toThrow(/limite/);
    expect((await getBooking(booking.id)).startAt.toISOString()).toBe(at(17, 30).toISOString());
  });

  test("dentro da janela tardia: cliente é recusado, staff remarca", async () => {
    // Reserva daqui a 3h: dentro das 24h sem remarcação grátis (default).
    const soon = new Date(Date.now() + 3 * 3_600_000);
    const booking = await seedBooking({ startAt: soon });
    await expect(reschedule(booking.id, at(16), "customer")).rejects.toThrow(/prazo/);
    const updated = await reschedule(booking.id, at(16), "staff");
    expect(updated.startAt.toISOString()).toBe(at(16).toISOString());
  });

  test("slot fora do expediente ou ocupado vira SLOT_TAKEN", async () => {
    const booking = await seedBooking({ startAt: at(13, 0, NEXT_MONDAY) });
    await seedBooking({ startAt: at(14, 0, NEXT_MONDAY) });
    await expect(reschedule(booking.id, at(10, 0, TUESDAY))).rejects.toThrow(SLOT_TAKEN);
    await expect(reschedule(booking.id, at(14, 0, NEXT_MONDAY))).rejects.toThrow(SLOT_TAKEN);
    // Fora da grade (granularidade 15min) também não é slot.
    await expect(reschedule(booking.id, at(15, 7, NEXT_MONDAY))).rejects.toThrow(SLOT_TAKEN);
    const unchanged = await getBooking(booking.id);
    expect(unchanged.startAt.toISOString()).toBe(at(13, 0, NEXT_MONDAY).toISOString());
    expect(unchanged.rescheduleCount).toBe(0);
  });

  test("novo horário no passado ou além de maxAdvanceDays é recusado", async () => {
    const booking = await seedBooking({ startAt: at(15, 0, NEXT_MONDAY) });
    const past = new Date(Math.floor((Date.now() - 2 * 3_600_000) / 900_000) * 900_000);
    await expect(reschedule(booking.id, past)).rejects.toThrow(SLOT_TAKEN);
    const tooFar = new Date(Date.parse(`${MONDAY}T12:00:00.000Z`) + 63 * 86_400_000);
    await expect(reschedule(booking.id, tooFar)).rejects.toThrow(SLOT_TAKEN);
    expect((await getBooking(booking.id)).rescheduleCount).toBe(0);
  });

  test("reserva COMPLETED, CANCELLED ou aguardando pagamento é recusada", async () => {
    for (const status of ["COMPLETED", "CANCELLED", "PENDING_PAYMENT"] as const) {
      const booking = await seedBooking({ startAt: at(8, 0, NEXT_MONDAY), status });
      await expect(reschedule(booking.id, at(17, 0, NEXT_MONDAY))).rejects.toThrow(/não pode mais ser remarcada/);
      await runWithPlatformScope(() => db.booking.delete({ where: { id: booking.id } }));
    }
  });

  test("mesmo horário atual é recusado sem gastar uma remarcação", async () => {
    const booking = await seedBooking({ startAt: at(17, 0, NEXT_MONDAY) });
    await expect(reschedule(booking.id, at(17, 0, NEXT_MONDAY))).rejects.toThrow(/diferente/);
    expect((await getBooking(booking.id)).rescheduleCount).toBe(0);
  });

  test("reserva paga: pagamento continua ligado, sem reembolso nem taxa", async () => {
    const booking = await seedBooking({ startAt: at(11, 0), paid: true });
    const updated = await reschedule(booking.id, at(11, 30));
    expect(updated.paymentStatus).toBe("PAID");
    expect(updated.paymentReceivedInCents).toBe(3000);
    expect(updated.onlinePaymentAmountInCents).toBe(3000);
    expect(updated.refundedAmountInCents).toBe(0);
    expect(updated.cancellationFeeInCents).toBe(0);
    expect(updated.stripePaymentIntentId).toBe(booking.stripePaymentIntentId);
    expect(updated.stripeCheckoutSessionId).toBe(booking.stripeCheckoutSessionId);
    expect(updated.paidAt?.toISOString()).toBe(booking.paidAt?.toISOString());
  });

  test("lista de espera é avisada sobre o horário antigo liberado", async () => {
    const booking = await seedBooking({ startAt: at(8, 0, TUESDAY), service: waitlistServiceId });
    const entry = await runWithPlatformScope(() =>
      db.waitlistEntry.create({
        data: {
          organizationId: org.id,
          serviceId: waitlistServiceId,
          customerId,
          desiredFrom: at(8, 0, TUESDAY),
          desiredUntil: at(9, 0, TUESDAY),
        },
      }),
    );
    // Move para a segunda (terça não tem expediente, mas a reserva antiga já estava lá).
    await reschedule(booking.id, at(15, 0, MONDAY));
    const after = await runWithPlatformScope(() => db.waitlistEntry.findUniqueOrThrow({ where: { id: entry.id } }));
    expect(after.status).toBe("NOTIFIED");
    expect(after.offeredStartAt?.toISOString()).toBe(at(8, 0, TUESDAY).toISOString());
  });

  test("falha ao avisar a lista de espera não desfaz nem derruba a remarcação", async () => {
    const booking = await seedBooking({ startAt: at(8) });
    mocks.waitlistFails = true;
    const updated = await reschedule(booking.id, at(8, 15));
    expect(updated.startAt.toISOString()).toBe(at(8, 15).toISOString());
    expect((await getBooking(booking.id)).rescheduleCount).toBe(1);
  });
});
