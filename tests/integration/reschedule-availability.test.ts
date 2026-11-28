import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({ host: "", sessionUserId: "" }));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: mocks.host }),
}));
vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: async () => ({
        user: { id: mocks.sessionUserId, name: "U", email: `${mocks.sessionUserId}@example.com`, emailVerified: true, twoFactorEnabled: true, role: "user" },
        session: { id: "s" },
      }),
    },
  },
}));
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limit")>()),
  checkRateLimit: async () => ({ allowed: true }),
}));

import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { runWithPlatformScope } from "@/lib/tenant-context";
import { getMyRescheduleAvailability, getStaffRescheduleAvailability } from "@/app/_actions/get-reschedule-availability";
import { futureMondayAt, futureMondayISO } from "../helpers/future-date";

/**
 * Horários para remarcar: serviço/profissional vêm da reserva (nunca do
 * input), a própria reserva não bloqueia o seu horário, e a posse é
 * verificada (cliente: customerId da sessão; staff: RBAC + próprio staff).
 */

const suffix = randomUUID().slice(0, 8);
const org = { id: randomUUID(), slug: `rsa-${suffix}` };
const otherOrg = { id: randomUUID(), slug: `rsa-o-${suffix}` };
const users = { owner: randomUUID(), proA: randomUUID(), proB: randomUUID(), cust: randomUUID(), otherCust: randomUUID(), otherOrgCust: randomUUID() };
const proAMember = randomUUID();
const proBMember = randomUUID();
const dateISO = futureMondayISO();
const ownStart = futureMondayAt(13); // 10:00 em São Paulo
const otherStart = futureMondayAt(15); // 12:00 em São Paulo
let ownBookingId: string;
let othersBookingId: string;
let otherOrgBookingId: string;

async function seedBase(organizationId: string, withWorkingHours: boolean) {
  const location = await db.location.create({ data: { organizationId, name: "Filial", addressLine1: "Rua 1", postalCode: "00000", city: "SP" } });
  const staff = await db.staff.create({ data: { organizationId, locationId: location.id, displayName: "Pro", memberId: organizationId === org.id ? proAMember : undefined } });
  const service = await db.service.create({ data: { organizationId, name: "Corte", durationMinutes: 60, priceInCents: 5000, paymentMode: "ON_SITE" } });
  await db.staffService.create({ data: { organizationId, staffId: staff.id, serviceId: service.id } });
  if (withWorkingHours) {
    await db.staffWorkingHours.create({ data: { organizationId, staffId: staff.id, weekday: 1, startTime: "08:00", endTime: "18:00" } });
  }
  return { locationId: location.id, staffId: staff.id, serviceId: service.id };
}

function bookingData(base: { locationId: string; staffId: string; serviceId: string }, organizationId: string, customerId: string, startAt: Date) {
  return {
    organizationId,
    locationId: base.locationId,
    staffId: base.staffId,
    serviceId: base.serviceId,
    customerId,
    startAt,
    endAt: new Date(startAt.getTime() + 60 * 60_000),
    status: "CONFIRMED" as const,
    priceInCents: 5000,
  };
}

beforeAll(async () => {
  await prisma.organization.createMany({
    data: [
      { id: org.id, slug: org.slug, name: "RSA Org" },
      { id: otherOrg.id, slug: otherOrg.slug, name: "RSA Other" },
    ],
  });
  await prisma.user.createMany({ data: Object.values(users).map((id) => ({ id, name: "U", email: `${id}@example.com`, emailVerified: true })) });
  await prisma.member.createMany({
    data: [
      { id: randomUUID(), organizationId: org.id, userId: users.owner, role: "owner" },
      { id: proAMember, organizationId: org.id, userId: users.proA, role: "professional" },
      { id: proBMember, organizationId: org.id, userId: users.proB, role: "professional" },
    ],
  });
  await runWithPlatformScope(async () => {
    const base = await seedBase(org.id, true);
    const custA = await db.customer.create({ data: { organizationId: org.id, name: "A", email: `${users.cust}@example.com`, userId: users.cust } });
    const custB = await db.customer.create({ data: { organizationId: org.id, name: "B", email: `${users.otherCust}@example.com`, userId: users.otherCust } });
    ownBookingId = (await db.booking.create({ data: bookingData(base, org.id, custA.id, ownStart) })).id;
    othersBookingId = (await db.booking.create({ data: bookingData(base, org.id, custB.id, otherStart) })).id;

    const otherBase = await seedBase(otherOrg.id, true);
    const otherCust = await db.customer.create({ data: { organizationId: otherOrg.id, name: "C", email: `${users.otherOrgCust}@example.com`, userId: users.otherOrgCust } });
    otherOrgBookingId = (await db.booking.create({ data: bookingData(otherBase, otherOrg.id, otherCust.id, ownStart) })).id;
  });
});

afterAll(async () => {
  const orgIds = [org.id, otherOrg.id];
  await runWithPlatformScope(async () => {
    await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.customer.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.staffService.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.staffWorkingHours.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.service.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.staff.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.location.deleteMany({ where: { organizationId: { in: orgIds } } });
  });
  await prisma.member.deleteMany({ where: { organizationId: { in: orgIds } } });
  await prisma.user.deleteMany({ where: { id: { in: Object.values(users) } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.$disconnect();
});

beforeEach(() => {
  mocks.host = `${org.slug}.${process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localhost:3000"}`;
  mocks.sessionUserId = users.cust;
});

const startsOf = (result: { data?: { startAt: string }[] } | undefined) => (result?.data ?? []).map((slot) => slot.startAt);

describe("getMyRescheduleAvailability", () => {
  test("a propria reserva nao bloqueia o seu horario, a de outro cliente bloqueia", async () => {
    const result = await getMyRescheduleAvailability({ bookingId: ownBookingId, dateISO });
    const starts = startsOf(result);
    expect(starts).toContain(ownStart.toISOString());
    expect(starts).not.toContain(otherStart.toISOString());
    expect(result?.data?.[0]).toEqual({ startAt: expect.any(String), time: expect.stringMatching(/^\d{2}:\d{2}$/) });
  });

  test("reserva de outro cliente da mesma org vira nao encontrada", async () => {
    const result = await getMyRescheduleAvailability({ bookingId: othersBookingId, dateISO });
    expect(result?.serverError).toBe("Reserva não encontrada.");
    expect(result?.data).toBeUndefined();
  });

  test("reserva de outra organizacao vira nao encontrada", async () => {
    const result = await getMyRescheduleAvailability({ bookingId: otherOrgBookingId, dateISO });
    expect(result?.serverError).toBe("Reserva não encontrada.");
  });

  test("input com serviceId/staffId extras e ignorado (so bookingId e dateISO valem)", async () => {
    const result = await getMyRescheduleAvailability({ bookingId: ownBookingId, dateISO, serviceId: randomUUID(), staffId: randomUUID() } as never);
    expect(startsOf(result)).toContain(ownStart.toISOString());
  });
});

describe("getStaffRescheduleAvailability", () => {
  test("owner ve horarios da reserva (propria excluida do conflito)", async () => {
    mocks.sessionUserId = users.owner;
    const result = await getStaffRescheduleAvailability({ bookingId: ownBookingId, dateISO });
    expect(startsOf(result)).toContain(ownStart.toISOString());
  });

  test("professional do proprio staff ve; professional de outro staff nao", async () => {
    mocks.sessionUserId = users.proA;
    expect(startsOf(await getStaffRescheduleAvailability({ bookingId: ownBookingId, dateISO }))).toContain(ownStart.toISOString());

    mocks.sessionUserId = users.proB;
    const denied = await getStaffRescheduleAvailability({ bookingId: ownBookingId, dateISO });
    expect(denied?.serverError).toBe("Reserva não encontrada.");
  });

  test("reserva de outra organizacao vira nao encontrada", async () => {
    mocks.sessionUserId = users.owner;
    const result = await getStaffRescheduleAvailability({ bookingId: otherOrgBookingId, dateISO });
    expect(result?.serverError).toBe("Reserva não encontrada.");
  });

  test("cliente sem membership e recusado", async () => {
    mocks.sessionUserId = users.cust;
    const result = await getStaffRescheduleAvailability({ bookingId: ownBookingId, dateISO });
    expect(result?.serverError).toBeTruthy();
    expect(result?.data).toBeUndefined();
  });
});
