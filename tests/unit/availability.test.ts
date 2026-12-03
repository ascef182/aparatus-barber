import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { runWithPlatformScope, runWithTenant } from "@/lib/tenant-context";
import { getAvailableSlots } from "@/lib/scheduling/availability";

/**
 * Motor de disponibilidade (lib/scheduling/availability.ts) — working hours,
 * buffers, ausências, períodos fechados e transições de DST em Europe/Berlin.
 * Sem settings salvos -> defaults (slotGranularityMinutes=15, minLeadTimeMinutes=60,
 * maxAdvanceDays=60).
 */

const TZ = "Europe/Berlin";
const org = { id: randomUUID(), slug: `avail-${randomUUID().slice(0, 8)}` };
let locationId: string;
let staffId: string;
let serviceId: string; // 30min, sem buffer
let bufferedServiceId: string; // 30min + 15min buffer antes/depois (total 60min)

// "now" alguns dias antes de cada data de teste — dentro da janela de
// antecedência máxima (60 dias) e sem colidir com o lead time mínimo (60min).
const daysBefore = (dateISO: string, days: number) =>
  new Date(new Date(`${dateISO}T00:00:00Z`).getTime() - days * 86_400_000);

beforeAll(async () => {
  await prisma.organization.create({
    data: { id: org.id, name: "Avail Org", slug: org.slug, timezone: TZ },
  });
  await runWithPlatformScope(async () => {
    const location = await db.location.create({
      data: {
        organizationId: org.id,
        name: "Filial",
        addressLine1: "Str 1",
        postalCode: "10115",
        city: "Berlin",
      },
    });
    locationId = location.id;

    const staff = await db.staff.create({
      data: { organizationId: org.id, locationId, displayName: "Ana" },
    });
    staffId = staff.id;

    const service = await db.service.create({
      data: {
        organizationId: org.id,
        name: "Corte",
        durationMinutes: 30,
        priceInCents: 3000,
      },
    });
    serviceId = service.id;
    await db.staffService.create({
      data: { organizationId: org.id, staffId, serviceId },
    });

    const bufferedService = await db.service.create({
      data: {
        organizationId: org.id,
        name: "Corte com buffer",
        durationMinutes: 30,
        bufferBeforeMinutes: 15,
        bufferAfterMinutes: 15,
        priceInCents: 3000,
      },
    });
    bufferedServiceId = bufferedService.id;
    await db.staffService.create({
      data: { organizationId: org.id, staffId, serviceId: bufferedServiceId },
    });

    // Segunda-feira (weekday=1): 2026-08-10 e 2026-08-17.
    await db.staffWorkingHours.create({
      data: { organizationId: org.id, staffId, weekday: 1, startTime: "09:00", endTime: "18:00" },
    });
    // Domingo (weekday=0): 2026-03-29 (CET->CEST) e 2026-10-25 (CEST->CET).
    await db.staffWorkingHours.create({
      data: { organizationId: org.id, staffId, weekday: 0, startTime: "09:00", endTime: "18:00" },
    });
  });
});

afterAll(async () => {
  await runWithPlatformScope(async () => {
    await db.booking.deleteMany({ where: { organizationId: org.id } });
    await db.staffAbsence.deleteMany({ where: { organizationId: org.id } });
    await db.closedPeriod.deleteMany({ where: { organizationId: org.id } });
    await db.staffWorkingHours.deleteMany({ where: { organizationId: org.id } });
    await db.staffService.deleteMany({ where: { organizationId: org.id } });
    await db.service.deleteMany({ where: { organizationId: org.id } });
    await db.staff.deleteMany({ where: { organizationId: org.id } });
    await db.location.deleteMany({ where: { organizationId: org.id } });
  });
  await prisma.organization.delete({ where: { id: org.id } });
  await prisma.$disconnect();
});

describe("availability engine", () => {
  test("slot correto gerado para staff com working hours 09:00-18:00", async () => {
    const slots = await runWithTenant(org.id, () =>
      getAvailableSlots({ serviceId, dateISO: "2026-08-10", now: daysBefore("2026-08-10", 5) }),
    );
    // 30min de duração, granularidade 15min: último cursor válido é 17:30.
    // (17:30 - 09:00) / 15min + 1 = 35 slots.
    expect(slots).toHaveLength(35);
    expect(slots[0]?.time).toBe("09:00");
    expect(slots.at(-1)?.time).toBe("17:30");
    expect(slots[0]?.staffIds).toEqual([staffId]);
  });

  test("buffer before/after aplicado corretamente", async () => {
    const slots = await runWithTenant(org.id, () =>
      getAvailableSlots({ serviceId: bufferedServiceId, dateISO: "2026-08-10", now: daysBefore("2026-08-10", 5) }),
    );
    // total = 15+30+15 = 60min: último cursor válido é 17:00.
    // (17:00 - 09:00) / 15min + 1 = 33 slots (menos que os 35 sem buffer).
    expect(slots).toHaveLength(33);
    expect(slots[0]?.time).toBe("09:00");
    expect(slots.at(-1)?.time).toBe("17:00");
  });

  test("slot indisponível quando StaffAbsence cobre o período", async () => {
    const { tenantTimeToUtc } = await import("@/lib/dates");
    await runWithPlatformScope(() =>
      db.staffAbsence.create({
        data: {
          organizationId: org.id,
          staffId,
          startAt: tenantTimeToUtc("2026-08-10", "09:00", TZ),
          endAt: tenantTimeToUtc("2026-08-10", "12:00", TZ),
        },
      }),
    );
    try {
      const slots = await runWithTenant(org.id, () =>
        getAvailableSlots({ serviceId, dateISO: "2026-08-10", now: daysBefore("2026-08-10", 5) }),
      );
      expect(slots.every((s) => s.time >= "12:00")).toBe(true);
      expect(slots[0]?.time).toBe("12:00");
    } finally {
      await runWithPlatformScope(() =>
        db.staffAbsence.deleteMany({ where: { organizationId: org.id } }),
      );
    }
  });

  test("slot indisponível quando ClosedPeriod do tenant cobre o período", async () => {
    const { tenantDayStartUtc, tenantDayEndUtc } = await import("@/lib/dates");
    await runWithPlatformScope(() =>
      db.closedPeriod.create({
        data: {
          organizationId: org.id,
          name: "Feriado",
          startAt: tenantDayStartUtc("2026-08-17", TZ),
          endAt: tenantDayEndUtc("2026-08-17", TZ),
        },
      }),
    );
    try {
      const slots = await runWithTenant(org.id, () =>
        getAvailableSlots({ serviceId, dateISO: "2026-08-17", now: daysBefore("2026-08-17", 5) }),
      );
      expect(slots).toHaveLength(0);
    } finally {
      await runWithPlatformScope(() =>
        db.closedPeriod.deleteMany({ where: { organizationId: org.id } }),
      );
    }
  });

  test("transição DST CET->CEST (2026-03-29) não gera slot fantasma", async () => {
    const slots = await runWithTenant(org.id, () =>
      getAvailableSlots({ serviceId, dateISO: "2026-03-29", now: daysBefore("2026-03-29", 5) }),
    );
    expect(slots).toHaveLength(35);
    expect(slots[0]?.time).toBe("09:00");
    expect(slots.at(-1)?.time).toBe("17:30");
    // 09:00 Berlin já em CEST (UTC+2) nesta data -> 07:00 UTC.
    expect(slots[0]?.startAt.toISOString()).toBe("2026-03-29T07:00:00.000Z");
  });

  test("transição DST CEST->CET (2026-10-25) não duplica slot", async () => {
    const slots = await runWithTenant(org.id, () =>
      getAvailableSlots({ serviceId, dateISO: "2026-10-25", now: daysBefore("2026-10-25", 5) }),
    );
    expect(slots).toHaveLength(35);
    expect(slots[0]?.time).toBe("09:00");
    expect(slots.at(-1)?.time).toBe("17:30");
    // 09:00 Berlin já em CET (UTC+1) nesta data -> 08:00 UTC.
    expect(slots[0]?.startAt.toISOString()).toBe("2026-10-25T08:00:00.000Z");
  });
  describe("excludeBookingId (remarcacao)", () => {
    const dateISO = "2026-08-17";
    let bookingId: string;
    let customerId: string;

    beforeAll(async () => {
      const { tenantTimeToUtc } = await import("@/lib/dates");
      await runWithPlatformScope(async () => {
        const customer = await db.customer.create({
          data: { organizationId: org.id, name: "Cliente", email: "reschedule@example.com" },
        });
        customerId = customer.id;
        const created = await db.booking.create({
          data: {
            organizationId: org.id,
            locationId,
            staffId,
            serviceId,
            customerId,
            startAt: tenantTimeToUtc(dateISO, "10:00", TZ),
            endAt: tenantTimeToUtc(dateISO, "10:30", TZ),
            status: "CONFIRMED",
            priceInCents: 3000,
          },
        });
        bookingId = created.id;
      });
    });

    afterAll(async () => {
      await runWithPlatformScope(async () => {
        await db.booking.deleteMany({ where: { organizationId: org.id } });
        await db.customer.deleteMany({ where: { organizationId: org.id } });
      });
    });

    const times = (excludeBookingId?: string) =>
      runWithTenant(org.id, () =>
        getAvailableSlots({ serviceId, dateISO, excludeBookingId, now: daysBefore(dateISO, 5) }),
      ).then((slots) => slots.map((s) => s.time));

    test("sem excludeBookingId, 10:15 nao e oferecido", async () => {
      const t = await times();
      expect(t).not.toContain("10:15");
      expect(t).not.toContain("10:00");
    });

    test("com o id da propria reserva, 10:15 e 10:00 voltam a ser oferecidos", async () => {
      const t = await times(bookingId);
      expect(t).toContain("10:15");
      expect(t).toContain("10:00");
    });

    test("id de OUTRA reserva nao libera o slot", async () => {
      expect(await times(randomUUID())).not.toContain("10:15");
    });

    test("id de reserva de OUTRO tenant nao libera nada (consulta escopada)", async () => {
      const otherOrg = { id: randomUUID(), slug: `avail-x-${randomUUID().slice(0, 8)}` };
      await prisma.organization.create({
        data: { id: otherOrg.id, name: "Other", slug: otherOrg.slug, timezone: TZ },
      });
      try {
        // Consulta no tenant do outro org com o id da reserva deste org: sem
        // servico/staff proprios nao ha slots, e a reserva alheia nunca e lida.
        const slots = await runWithTenant(otherOrg.id, () =>
          getAvailableSlots({ serviceId, dateISO, excludeBookingId: bookingId, now: daysBefore(dateISO, 5) }),
        );
        expect(slots).toEqual([]);
        // E no tenant dono, o id de outro tenant (inexistente aqui) e inerte.
        expect(await times(randomUUID())).not.toContain("10:15");
      } finally {
        await prisma.organization.delete({ where: { id: otherOrg.id } });
      }
    });
  });
});
