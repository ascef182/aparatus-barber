import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";

const mocks = vi.hoisted(() => ({
  host: "",
  sessionUserId: "",
  checkRateLimit: vi.fn(),
  realCheckRateLimit: null as null | ((key: string, opts: { windowSeconds: number; max: number }) => Promise<{ allowed: boolean; remaining: number }>),
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: mocks.host }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: async () => ({
        user: {
          id: mocks.sessionUserId,
          name: "U",
          email: `${mocks.sessionUserId}@example.com`,
          emailVerified: true,
          twoFactorEnabled: true,
          role: "user",
        },
        session: { id: "s" },
      }),
    },
  },
}));
vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/rate-limit")>();
  mocks.realCheckRateLimit = mod.checkRateLimit;
  return { ...mod, checkRateLimit: mocks.checkRateLimit };
});
vi.mock("@/lib/notifications", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/notifications")>();
  return {
    ...mod,
    enqueueBookingNotification: vi.fn(async () => undefined),
    removeBookingNotification: vi.fn(async () => undefined),
  };
});

import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { runWithPlatformScope } from "@/lib/tenant-context";
import { rescheduleBookingAsStaff, rescheduleMyBooking } from "@/app/_actions/reschedule-booking";
import { futureMondayAt } from "../helpers/future-date";

const NOT_FOUND = "Reserva não encontrada.";
const suffix = randomUUID().slice(0, 8);
const orgX = { id: randomUUID(), slug: `rsx-${suffix}` };
const orgY = { id: randomUUID(), slug: `rsy-${suffix}` };
const users = {
  customerA: randomUUID(),
  customerB: randomUUID(),
  customerY: randomUUID(),
  owner: randomUUID(),
  proA: randomUUID(),
  proB: randomUUID(),
  rateLimited: randomUUID(),
};
const proAMemberId = randomUUID();
const proBMemberId = randomUUID();
const ids = {
  location: "",
  service: "",
  staffA: "",
  staffB: "",
  customerA: "",
  customerB: "",
  bookingA: "",
  bookingB: "",
  bookingStaffB: "",
  bookingStaffA: "",
  bookingOrgY: "",
};
let hour = 8;

function slot(h: number, minute = 0) {
  return new Date(futureMondayAt(h).getTime() + minute * 60_000);
}

function hostFor(slug: string) {
  return `${slug}.${process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localhost:3000"}`;
}

function as(userId: string, slug = orgX.slug) {
  mocks.sessionUserId = userId;
  mocks.host = hostFor(slug);
}

function getBooking(id: string) {
  return runWithPlatformScope(() => db.booking.findUniqueOrThrow({ where: { id } }));
}

async function createBooking(organizationId: string, staffId: string, customerId: string, serviceId: string, locationId: string) {
  const startAt = slot(hour);
  hour += 1;
  return runWithPlatformScope(() =>
    db.booking.create({
      data: {
        organizationId,
        locationId,
        staffId,
        serviceId,
        customerId,
        startAt,
        endAt: new Date(startAt.getTime() + 30 * 60_000),
        status: "CONFIRMED",
        priceInCents: 3000,
      },
    }),
  );
}

beforeAll(async () => {
  await prisma.organization.createMany({
    data: [
      { id: orgX.id, slug: orgX.slug, name: "Org X" },
      { id: orgY.id, slug: orgY.slug, name: "Org Y" },
    ],
  });
  await prisma.user.createMany({
    data: Object.values(users).map((id) => ({ id, name: "U", email: `${id}@example.com`, emailVerified: true })),
  });
  // Clientes finais (customerA/B/Y, rateLimited) NÃO têm Member, como na
  // vida real: o customerActionClient não depende de membership. Só staff.
  await prisma.member.createMany({
    data: [
      { id: randomUUID(), organizationId: orgX.id, userId: users.owner, role: "owner" },
      { id: proAMemberId, organizationId: orgX.id, userId: users.proA, role: "professional" },
      { id: proBMemberId, organizationId: orgX.id, userId: users.proB, role: "professional" },
    ],
  });

  await runWithPlatformScope(async () => {
    const seedOrg = async (organizationId: string) => {
      const location = await db.location.create({
        data: { organizationId, name: "Filial", addressLine1: "Rua 1", postalCode: "00000", city: "SP" },
      });
      const service = await db.service.create({
        data: { organizationId, name: "Corte", durationMinutes: 30, priceInCents: 3000, paymentMode: "ON_SITE" },
      });
      return { locationId: location.id, serviceId: service.id };
    };
    const x = await seedOrg(orgX.id);
    ids.location = x.locationId;
    ids.service = x.serviceId;
    ids.staffA = (
      await db.staff.create({ data: { organizationId: orgX.id, locationId: x.locationId, displayName: "A", memberId: proAMemberId } })
    ).id;
    ids.staffB = (
      await db.staff.create({ data: { organizationId: orgX.id, locationId: x.locationId, displayName: "B", memberId: proBMemberId } })
    ).id;
    await db.staffService.createMany({
      data: [
        { organizationId: orgX.id, staffId: ids.staffA, serviceId: x.serviceId },
        { organizationId: orgX.id, staffId: ids.staffB, serviceId: x.serviceId },
      ],
    });
    await db.staffWorkingHours.createMany({
      data: [ids.staffA, ids.staffB].map((staffId) => ({
        organizationId: orgX.id,
        staffId,
        weekday: 1,
        startTime: "00:00",
        endTime: "23:59",
      })),
    });
    ids.customerA = (
      await db.customer.create({
        data: { organizationId: orgX.id, name: "A", email: `${users.customerA}@example.com`, userId: users.customerA },
      })
    ).id;
    ids.customerB = (
      await db.customer.create({
        data: { organizationId: orgX.id, name: "B", email: `${users.customerB}@example.com`, userId: users.customerB },
      })
    ).id;
    ids.bookingA = (await createBooking(orgX.id, ids.staffA, ids.customerA, x.serviceId, x.locationId)).id;
    ids.bookingB = (await createBooking(orgX.id, ids.staffA, ids.customerB, x.serviceId, x.locationId)).id;
    ids.bookingStaffB = (await createBooking(orgX.id, ids.staffB, ids.customerB, x.serviceId, x.locationId)).id;
    ids.bookingStaffA = (await createBooking(orgX.id, ids.staffA, ids.customerB, x.serviceId, x.locationId)).id;

    const y = await seedOrg(orgY.id);
    const staffY = await db.staff.create({ data: { organizationId: orgY.id, locationId: y.locationId, displayName: "Y" } });
    const customerY = await db.customer.create({
      data: { organizationId: orgY.id, name: "Y", email: `y-${users.customerY}@example.com` },
    });
    ids.bookingOrgY = (await createBooking(orgY.id, staffY.id, customerY.id, y.serviceId, y.locationId)).id;
  });
});

afterAll(async () => {
  const orgIds = [orgX.id, orgY.id];
  const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    await owner.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
  } finally {
    await owner.$disconnect();
  }
  await runWithPlatformScope(async () => {
    await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.customer.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.staffWorkingHours.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.staffService.deleteMany({ where: { organizationId: { in: orgIds } } });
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
  as(users.customerA);
  mocks.checkRateLimit.mockResolvedValue({ allowed: true, remaining: 9 });
});
afterEach(() => vi.clearAllMocks());

describe("A01: IDOR na remarcação", () => {
  test("cliente A não remarca a reserva do cliente B na mesma org", async () => {
    const before = await getBooking(ids.bookingB);
    as(users.customerA);
    const result = await rescheduleMyBooking({ bookingId: ids.bookingB, newStartAt: slot(16).toISOString() });
    expect(result.serverError).toBe(NOT_FOUND);
    const after = await getBooking(ids.bookingB);
    expect(after.startAt).toEqual(before.startAt);
    expect(after.rescheduleCount).toBe(0);
  });

  test("cliente da org X não remarca reserva da org Y (nenhuma linha alterada)", async () => {
    const before = await getBooking(ids.bookingOrgY);
    as(users.customerA, orgX.slug);
    const result = await rescheduleMyBooking({ bookingId: ids.bookingOrgY, newStartAt: slot(16).toISOString() });
    expect(result.serverError).toBe(NOT_FOUND);
    // Mesmo pela conta na própria org Y, sendo outro cliente.
    as(users.customerY, orgY.slug);
    const fromY = await rescheduleMyBooking({ bookingId: ids.bookingOrgY, newStartAt: slot(16).toISOString() });
    expect(fromY.serverError).toBe(NOT_FOUND);
    const after = await getBooking(ids.bookingOrgY);
    expect(after.startAt).toEqual(before.startAt);
    expect(after.rescheduleCount).toBe(0);
  });

  test("staff de outra org não remarca reserva da org Y", async () => {
    as(users.owner, orgX.slug);
    const result = await rescheduleBookingAsStaff({ bookingId: ids.bookingOrgY, newStartAt: slot(16).toISOString() });
    expect(result.serverError).toBe(NOT_FOUND);
    expect((await getBooking(ids.bookingOrgY)).rescheduleCount).toBe(0);
  });

  test("professional não remarca reserva de outro profissional", async () => {
    as(users.proA);
    const result = await rescheduleBookingAsStaff({ bookingId: ids.bookingStaffB, newStartAt: slot(16).toISOString() });
    expect(result.serverError).toBe(NOT_FOUND);
    expect((await getBooking(ids.bookingStaffB)).rescheduleCount).toBe(0);
  });

  test("Member de staff não ganha atalho pelo fluxo de cliente (rescheduleMyBooking)", async () => {
    // proA atende bookingStaffA, mas não é o Customer dela: pela porta do
    // cliente, ser Member não conta, só a posse do Customer da sessão.
    const before = await getBooking(ids.bookingStaffA);
    as(users.proA);
    const result = await rescheduleMyBooking({ bookingId: ids.bookingStaffA, newStartAt: slot(16).toISOString() });
    expect(result.serverError).toBe(NOT_FOUND);
    as(users.owner);
    const fromOwner = await rescheduleMyBooking({ bookingId: ids.bookingStaffA, newStartAt: slot(16).toISOString() });
    expect(fromOwner.serverError).toBe(NOT_FOUND);
    const after = await getBooking(ids.bookingStaffA);
    expect(after.startAt).toEqual(before.startAt);
    expect(after.rescheduleCount).toBe(0);
  });

  test("controle positivo: cliente remarca a própria reserva e o profissional a dele", async () => {
    as(users.customerA);
    const own = await rescheduleMyBooking({ bookingId: ids.bookingA, newStartAt: slot(16).toISOString() });
    expect(own.serverError).toBeUndefined();
    expect(own.data?.startAt).toBe(slot(16).toISOString());

    as(users.proA);
    const pro = await rescheduleBookingAsStaff({ bookingId: ids.bookingStaffA, newStartAt: slot(17).toISOString() });
    expect(pro.serverError).toBeUndefined();
    expect((await getBooking(ids.bookingStaffA)).startAt.toISOString()).toBe(slot(17).toISOString());

    const audit = await runWithPlatformScope(() =>
      db.auditLog.findMany({ where: { action: "BOOKING_RESCHEDULED", entityId: ids.bookingStaffA } }),
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]?.actorId).toBe(users.proA);
    expect(audit[0]?.organizationId).toBe(orgX.id);
  });
});

describe("A03: validação de input", () => {
  const invalid = [
    ["bookingId não-uuid", { bookingId: "123", newStartAt: slot(16).toISOString() }],
    ["newStartAt não-ISO", { bookingId: randomUUID(), newStartAt: "amanhã às 10h" }],
    ["newStartAt sem fuso", { bookingId: randomUUID(), newStartAt: "2030-01-01T10:00:00" }],
    ["newStartAt com 10 mil caracteres", { bookingId: randomUUID(), newStartAt: `2030-01-01T10:00:00.000Z${"9".repeat(10_000)}` }],
  ] as const;

  test.each(invalid)("%s: erro de validação sem tocar a reserva", async (_label, input) => {
    const before = await getBooking(ids.bookingB);
    as(users.customerB);
    const customer = await rescheduleMyBooking(input as never);
    expect(customer.validationErrors).toBeDefined();
    as(users.owner);
    const staff = await rescheduleBookingAsStaff(input as never);
    expect(staff.validationErrors).toBeDefined();
    // O único rate limit permitido antes da validação é o gate genérico do
    // customerActionClient (middleware roda antes do inputSchema); o de
    // remarcação, ou qualquer outro, não pode ser consumido por input inválido.
    const keys = mocks.checkRateLimit.mock.calls.map(([key]) => String(key));
    expect(keys.filter((key) => !key.startsWith("customer-action:"))).toEqual([]);
    const after = await getBooking(ids.bookingB);
    expect(after.startAt).toEqual(before.startAt);
    expect(after.rescheduleCount).toBe(before.rescheduleCount);
  });
});

describe("A04: rate limit e limite de remarcações", () => {
  test("a 11ª tentativa em 1 minuto por usuário é recusada (chave reschedule:{userId})", async () => {
    mocks.checkRateLimit.mockImplementation((key: string, opts: { windowSeconds: number; max: number }) =>
      mocks.realCheckRateLimit!(key, opts),
    );
    as(users.rateLimited);
    const results = [];
    for (let i = 0; i < 11; i++) {
      results.push(await rescheduleMyBooking({ bookingId: randomUUID(), newStartAt: slot(16).toISOString() }));
    }
    expect(results.slice(0, 10).every((r) => r.serverError === NOT_FOUND)).toBe(true);
    expect(results[10]?.serverError).toMatch(/Muitas tentativas/);
    expect(mocks.checkRateLimit).toHaveBeenCalledWith(`reschedule:${users.rateLimited}`, { windowSeconds: 60, max: 10 });
  });

  test("staff também passa pelo rate limit", async () => {
    mocks.checkRateLimit.mockResolvedValue({ allowed: false, remaining: 0 });
    as(users.owner);
    const result = await rescheduleBookingAsStaff({ bookingId: ids.bookingB, newStartAt: slot(16).toISOString() });
    expect(result.serverError).toMatch(/Muitas tentativas/);
    expect(mocks.checkRateLimit).toHaveBeenCalledWith(`reschedule:${users.owner}`, { windowSeconds: 60, max: 10 });
    expect((await getBooking(ids.bookingB)).rescheduleCount).toBe(0);
  });

  test("cliente não passa de MAX_RESCHEDULES na mesma reserva", async () => {
    as(users.customerB);
    const first = await rescheduleMyBooking({ bookingId: ids.bookingB, newStartAt: slot(13).toISOString() });
    expect(first.serverError).toBeUndefined();
    const second = await rescheduleMyBooking({ bookingId: ids.bookingB, newStartAt: slot(14).toISOString() });
    expect(second.serverError).toBeUndefined();
    const third = await rescheduleMyBooking({ bookingId: ids.bookingB, newStartAt: slot(15).toISOString() });
    expect(third.serverError).toMatch(/limite/);
    expect((await getBooking(ids.bookingB)).rescheduleCount).toBe(2);
  });
});
