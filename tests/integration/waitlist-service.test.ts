import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { runWithPlatformScope, runWithTenant } from "@/lib/tenant-context";
import { cancelBooking, createBooking } from "@/lib/services/booking-service";
import {
  claimWaitlistSlot,
  expireStaleWaitlistNotifications,
  joinWaitlist,
} from "@/lib/services/waitlist-service";
import { futureMondayAt, futureMondayISO } from "../helpers/future-date";

/**
 * Ciclo de vida completo da waitlist: join -> cancelamento notifica ->
 * claim dentro da janela cria booking -> claim fora da janela/já
 * reivindicada é rejeitado -> varredura de manutenção reverte NOTIFIED
 * expirado de volta pra ACTIVE. Cobertura nova, sem teste prévio.
 */

const org = { id: randomUUID(), slug: `waitlist-${randomUUID().slice(0, 8)}` };
let staffId: string;
let serviceId: string;
let bookerCustomerId: string; // quem reserva e depois cancela o slot
let waiterCustomerId: string; // quem está na fila de espera

const MONDAY = futureMondayISO();
function at(hour: number) {
  return futureMondayAt(hour, MONDAY);
}

beforeAll(async () => {
  await prisma.organization.create({ data: { id: org.id, name: "Waitlist Org", slug: org.slug } });
  await runWithPlatformScope(async () => {
    const location = await db.location.create({
      data: { organizationId: org.id, name: "Filial", addressLine1: "Str 1", postalCode: "10115", city: "Berlin" },
    });
    const staff = await db.staff.create({
      data: { organizationId: org.id, locationId: location.id, displayName: "Ana" },
    });
    staffId = staff.id;
    const service = await db.service.create({
      data: { organizationId: org.id, name: "Corte", durationMinutes: 30, priceInCents: 3000, paymentMode: "ON_SITE" },
    });
    serviceId = service.id;
    await db.staffService.create({ data: { organizationId: org.id, staffId, serviceId } });
    await db.staffWorkingHours.create({
      data: { organizationId: org.id, staffId, weekday: 1, startTime: "00:00", endTime: "23:59" },
    });
    bookerCustomerId = (
      await db.customer.create({ data: { organizationId: org.id, name: "Quem reserva" } })
    ).id;
    waiterCustomerId = (
      await db.customer.create({ data: { organizationId: org.id, name: "Quem espera" } })
    ).id;
  });
});

afterAll(async () => {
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
  await prisma.organization.delete({ where: { id: org.id } });
  await prisma.$disconnect();
});

describe("joinWaitlist", () => {
  test("cria uma entrada ACTIVE pro cliente convidado", async () => {
    const entry = await runWithTenant(org.id, () =>
      joinWaitlist({
        serviceId,
        desiredFrom: at(8),
        desiredUntil: at(18),
        customer: { name: "Convidado Fila", email: "fila@example.com" },
      }),
    );
    expect(entry.status).toBe("ACTIVE");
    expect(entry.organizationId).toBe(org.id);
  });
});

describe("cancelamento notifica a fila e claim reserva o slot liberado", () => {
  test("cancelar um booking vira NOTIFIED a entrada compatível; claim dentro da janela cria o booking", async () => {
    const booking = await runWithTenant(org.id, () =>
      createBooking({
        serviceId,
        staffId,
        startAt: at(10),
        customer: { name: "Quem Reserva", email: "booker@example.com" },
      }),
    );
    expect(booking.status).toBe("CONFIRMED");

    // Criada direto via db (não joinWaitlist) pra controlar o customerId
    // exato (waiterCustomerId), sem duplicar a lógica de find-or-create
    // guest/logado já testada nos testes de criação acima.
    const entry = await runWithPlatformScope(() =>
      db.waitlistEntry.create({
        data: {
          organizationId: org.id,
          serviceId,
          customerId: waiterCustomerId,
          desiredFrom: at(8),
          desiredUntil: at(18),
        },
      }),
    );
    expect(entry.status).toBe("ACTIVE");

    await runWithTenant(org.id, () => cancelBooking(booking.id));

    const notified = await runWithTenant(org.id, () =>
      db.waitlistEntry.findUniqueOrThrow({ where: { id: entry.id } }),
    );
    expect(notified.status).toBe("NOTIFIED");
    expect(notified.offeredStaffId).toBe(staffId);
    expect(notified.offeredStartAt?.getTime()).toBe(at(10).getTime());
    expect(notified.notifyExpiresAt).not.toBeNull();

    const claimedBooking = await runWithTenant(org.id, () =>
      claimWaitlistSlot(entry.id, waiterCustomerId, {
        customer: { name: "Quem Espera", email: "waiter@example.com" },
      }),
    );
    expect(claimedBooking.status).toBe("CONFIRMED");
    expect(claimedBooking.source).toBe("WAITLIST");
    expect(claimedBooking.startAt.getTime()).toBe(at(10).getTime());

    const claimedEntry = await runWithTenant(org.id, () =>
      db.waitlistEntry.findUniqueOrThrow({ where: { id: entry.id } }),
    );
    expect(claimedEntry.status).toBe("CLAIMED");
    expect(claimedEntry.claimedBookingId).toBe(claimedBooking.id);
  });
});

describe("claimWaitlistSlot — rejeições", () => {
  test("reivindicar uma entrada já CLAIMED é rejeitado sem lançar erro cru", async () => {
    const booking = await runWithTenant(org.id, () =>
      createBooking({
        serviceId,
        staffId,
        startAt: at(11),
        customer: { name: "Outro Booker", email: "booker2@example.com" },
      }),
    );
    const entry = await runWithPlatformScope(() =>
      db.waitlistEntry.create({
        data: { organizationId: org.id, serviceId, customerId: waiterCustomerId, desiredFrom: at(8), desiredUntil: at(18) },
      }),
    );
    await runWithTenant(org.id, () => cancelBooking(booking.id));
    await runWithTenant(org.id, () =>
      claimWaitlistSlot(entry.id, waiterCustomerId, {
        customer: { name: "Quem Espera", email: "waiter@example.com" },
      }),
    );

    await expect(
      runWithTenant(org.id, () =>
        claimWaitlistSlot(entry.id, waiterCustomerId, {
          customer: { name: "Quem Espera", email: "waiter@example.com" },
        }),
      ),
    ).rejects.toThrow("Esta vaga não está mais disponível pra reivindicar.");
  });

  test("reivindicar depois da janela de notificação expirar é rejeitado", async () => {
    const entry = await runWithPlatformScope(() =>
      db.waitlistEntry.create({
        data: {
          organizationId: org.id,
          serviceId,
          customerId: waiterCustomerId,
          desiredFrom: at(8),
          desiredUntil: at(18),
          status: "NOTIFIED",
          notifiedAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
          notifyExpiresAt: new Date(Date.now() - 60 * 60 * 1000), // expirou há 1h
          offeredStaffId: staffId,
          offeredStartAt: at(12),
        },
      }),
    );

    await expect(
      runWithTenant(org.id, () =>
        claimWaitlistSlot(entry.id, waiterCustomerId, {
          customer: { name: "Quem Espera", email: "waiter@example.com" },
        }),
      ),
    ).rejects.toThrow("Esta vaga não está mais disponível pra reivindicar.");
  });

  test("reivindicar com o customerId errado é rejeitado (posse)", async () => {
    const entry = await runWithPlatformScope(() =>
      db.waitlistEntry.create({
        data: {
          organizationId: org.id,
          serviceId,
          customerId: waiterCustomerId,
          desiredFrom: at(8),
          desiredUntil: at(18),
          status: "NOTIFIED",
          notifyExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
          offeredStaffId: staffId,
          offeredStartAt: at(13),
        },
      }),
    );

    await expect(
      runWithTenant(org.id, () =>
        claimWaitlistSlot(entry.id, bookerCustomerId, {
          customer: { name: "Outro cliente", email: "outro@example.com" },
        }),
      ),
    ).rejects.toThrow("Entrada não encontrada.");
  });
});

describe("expireStaleWaitlistNotifications", () => {
  test("reverte NOTIFIED com janela expirada de volta pra ACTIVE, preservando entradas ainda dentro da janela", async () => {
    const expired = await runWithPlatformScope(() =>
      db.waitlistEntry.create({
        data: {
          organizationId: org.id,
          serviceId,
          customerId: waiterCustomerId,
          desiredFrom: at(8),
          desiredUntil: at(18),
          status: "NOTIFIED",
          notifiedAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
          notifyExpiresAt: new Date(Date.now() - 60 * 60 * 1000),
          offeredStaffId: staffId,
          offeredStartAt: at(14),
        },
      }),
    );
    const stillValid = await runWithPlatformScope(() =>
      db.waitlistEntry.create({
        data: {
          organizationId: org.id,
          serviceId,
          customerId: waiterCustomerId,
          desiredFrom: at(8),
          desiredUntil: at(18),
          status: "NOTIFIED",
          notifiedAt: new Date(),
          notifyExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
          offeredStaffId: staffId,
          offeredStartAt: at(15),
        },
      }),
    );

    await expireStaleWaitlistNotifications();

    const [afterExpired, afterStillValid] = await Promise.all([
      runWithPlatformScope(() => db.waitlistEntry.findUniqueOrThrow({ where: { id: expired.id } })),
      runWithPlatformScope(() => db.waitlistEntry.findUniqueOrThrow({ where: { id: stillValid.id } })),
    ]);
    expect(afterExpired.status).toBe("ACTIVE");
    expect(afterExpired.notifyExpiresAt).toBeNull();
    expect(afterExpired.offeredStaffId).toBeNull();
    expect(afterStillValid.status).toBe("NOTIFIED");
  });
});
