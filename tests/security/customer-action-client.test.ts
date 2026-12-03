import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { PrismaClient } from "@/generated/prisma/client";

/**
 * customerActionClient é a porta do cliente final ({slug}.{root}/account).
 * Um cliente real NÃO tem Member na org: o cadastro em
 * app/t/[slug]/account/sign-in é um authClient.signUp.email puro, e Member
 * só nasce em createOrganization (owner) ou acceptInvitation (staff). Este
 * arquivo prova que o client funciona para esse usuário sem membership e
 * que isso não abre nenhuma porta de staff nem de dado alheio.
 */

type RateLimitOpts = { windowSeconds: number; max: number };

const mocks = vi.hoisted(() => ({
  host: "",
  sessionUserId: "",
  checkRateLimit: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: mocks.host }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: async () =>
        mocks.sessionUserId
          ? {
              user: {
                id: mocks.sessionUserId,
                name: "Cliente",
                email: `${mocks.sessionUserId}@example.com`,
                emailVerified: true,
                twoFactorEnabled: true,
                role: "user",
              },
              session: { id: "s" },
            }
          : null,
    },
  },
}));
vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/rate-limit")>();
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
import { customerActionClient, customerBookingActionClient } from "@/lib/safe-action";
import { cancelMyBooking } from "@/app/_actions/cancel-my-booking";
import { rescheduleMyBooking } from "@/app/_actions/reschedule-booking";
import { cancelBookingAsStaff } from "@/app/_actions/cancel-booking-as-staff";
import { settleLateCancelledDeposit } from "@/app/_actions/settle-deposit";
import { createBillingPortal } from "@/app/_actions/create-billing-portal";
import { futureMondayAt } from "../helpers/future-date";

const NOT_FOUND = "Reserva não encontrada.";
const UNAVAILABLE = "Organização indisponível.";
const DAY_MS = 24 * 60 * 60 * 1000;
const suffix = randomUUID().slice(0, 8);
const orgX = { id: randomUUID(), slug: `cax-${suffix}` };
const orgY = { id: randomUUID(), slug: `cay-${suffix}` };
const suspended = { id: randomUUID(), slug: `cas-${suffix}` };
const churned = { id: randomUUID(), slug: `cac-${suffix}` };
const trialExpired = { id: randomUUID(), slug: `cat-${suffix}` };
const allOrgIds = [orgX.id, orgY.id, suspended.id, churned.id, trialExpired.id];
const users = {
  customer: randomUUID(),
  otherCustomer: randomUUID(),
  rateLimited: randomUUID(),
};
const ids = {
  customer: "",
  ownCancel: "",
  ownReschedule: "",
  otherCustomers: "",
  orgY: "",
};

// Probe: o menor uso possível do client real, só pra ler o ctx.
const customerProbe = customerActionClient
  .inputSchema(z.object({}))
  .action(async ({ ctx }) => ({
    userId: ctx.user.id,
    orgId: ctx.organization.id,
    customerUserId: ctx.customer.userId,
    customerOrgId: ctx.customer.organizationId,
    hasMembership: "membership" in ctx,
  }));

const customerBookingProbe = customerBookingActionClient
  .inputSchema(z.object({}))
  .action(async ({ ctx }) => ({ orgId: ctx.organization.id }));

function hostFor(slug: string) {
  return `${slug}.${process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localhost:3000"}`;
}

function as(userId: string, slug = orgX.slug) {
  mocks.sessionUserId = userId;
  mocks.host = hostFor(slug);
}

function slot(h: number) {
  return futureMondayAt(h);
}

function getBooking(id: string) {
  return runWithPlatformScope(() => db.booking.findUniqueOrThrow({ where: { id } }));
}

/** Contador em memória com a mesma semântica de janela fixa do Redis. */
function inMemoryRateLimit() {
  const counts = new Map<string, number>();
  return async (key: string, opts: RateLimitOpts) => {
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    return { allowed: count <= opts.max, remaining: Math.max(0, opts.max - count) };
  };
}

beforeAll(async () => {
  await prisma.organization.createMany({
    data: [
      { ...orgX, name: "Org X" },
      { ...orgY, name: "Org Y" },
      { ...suspended, name: "Suspensa", status: "SUSPENDED" },
      { ...churned, name: "Churned", status: "CHURNED" },
      { ...trialExpired, name: "Trial vencido", createdAt: new Date(Date.now() - 30 * DAY_MS) },
    ],
  });
  await prisma.user.createMany({
    data: Object.values(users).map((id) => ({ id, name: "Cliente", email: `${id}@example.com`, emailVerified: true })),
  });
  // De propósito: NENHUM Member para estes usuários, em nenhuma org.

  await runWithPlatformScope(async () => {
    const seedOrg = async (organizationId: string) => {
      const location = await db.location.create({
        data: { organizationId, name: "Filial", addressLine1: "Rua 1", postalCode: "00000", city: "SP" },
      });
      const service = await db.service.create({
        data: { organizationId, name: "Corte", durationMinutes: 30, priceInCents: 3000, paymentMode: "ON_SITE" },
      });
      const staff = await db.staff.create({ data: { organizationId, locationId: location.id, displayName: "A" } });
      await db.staffService.create({ data: { organizationId, staffId: staff.id, serviceId: service.id } });
      await db.staffWorkingHours.create({
        data: { organizationId, staffId: staff.id, weekday: 1, startTime: "00:00", endTime: "23:59" },
      });
      return { locationId: location.id, serviceId: service.id, staffId: staff.id };
    };
    const book = (
      organizationId: string,
      seed: { locationId: string; serviceId: string; staffId: string },
      customerId: string,
      h: number,
    ) =>
      db.booking.create({
        data: {
          organizationId,
          locationId: seed.locationId,
          staffId: seed.staffId,
          serviceId: seed.serviceId,
          customerId,
          startAt: slot(h),
          endAt: new Date(slot(h).getTime() + 30 * 60_000),
          status: "CONFIRMED",
          priceInCents: 3000,
        },
      });

    const x = await seedOrg(orgX.id);
    ids.customer = (
      await db.customer.create({
        data: { organizationId: orgX.id, name: "Cliente", email: `${users.customer}@example.com`, userId: users.customer },
      })
    ).id;
    const other = await db.customer.create({
      data: { organizationId: orgX.id, name: "Outro", email: `${users.otherCustomer}@example.com`, userId: users.otherCustomer },
    });
    ids.ownCancel = (await book(orgX.id, x, ids.customer, 8)).id;
    ids.ownReschedule = (await book(orgX.id, x, ids.customer, 9)).id;
    ids.otherCustomers = (await book(orgX.id, x, other.id, 10)).id;

    const y = await seedOrg(orgY.id);
    // Mesmo usuário também é cliente da org Y (User global, Customer por org).
    const customerInY = await db.customer.create({
      data: { organizationId: orgY.id, name: "Cliente", email: `${users.customer}@example.com`, userId: users.customer },
    });
    ids.orgY = (await book(orgY.id, y, customerInY.id, 11)).id;
  });
});

afterAll(async () => {
  const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    await owner.auditLog.deleteMany({ where: { organizationId: { in: allOrgIds } } });
  } finally {
    await owner.$disconnect();
  }
  await runWithPlatformScope(async () => {
    await db.booking.deleteMany({ where: { organizationId: { in: allOrgIds } } });
    await db.customer.deleteMany({ where: { organizationId: { in: allOrgIds } } });
    await db.staffWorkingHours.deleteMany({ where: { organizationId: { in: allOrgIds } } });
    await db.staffService.deleteMany({ where: { organizationId: { in: allOrgIds } } });
    await db.service.deleteMany({ where: { organizationId: { in: allOrgIds } } });
    await db.staff.deleteMany({ where: { organizationId: { in: allOrgIds } } });
    await db.location.deleteMany({ where: { organizationId: { in: allOrgIds } } });
  });
  await prisma.member.deleteMany({ where: { organizationId: { in: allOrgIds } } });
  await prisma.user.deleteMany({ where: { id: { in: Object.values(users) } } });
  await prisma.organization.deleteMany({ where: { id: { in: allOrgIds } } });
  await prisma.$disconnect();
});

beforeEach(() => {
  as(users.customer);
  mocks.checkRateLimit.mockResolvedValue({ allowed: true, remaining: 99 });
});
afterEach(() => vi.clearAllMocks());

describe("cliente final sem Member usa o customerActionClient", () => {
  test("pré-condição: o cliente não tem Member em nenhuma org", async () => {
    const memberships = await prisma.member.findMany({ where: { userId: { in: Object.values(users) } } });
    expect(memberships).toEqual([]);
  });

  test("probe: ctx traz user, organization do host e Customer da sessão, sem membership", async () => {
    const result = await customerProbe({});
    expect(result.serverError).toBeUndefined();
    expect(result.data).toEqual({
      userId: users.customer,
      orgId: orgX.id,
      customerUserId: users.customer,
      customerOrgId: orgX.id,
      hasMembership: false,
    });
  });

  test("cancela a própria reserva", async () => {
    const result = await cancelMyBooking({ bookingId: ids.ownCancel });
    expect(result.serverError).toBeUndefined();
    expect((await getBooking(ids.ownCancel)).status).toBe("CANCELLED");
  });

  test("remarca a própria reserva", async () => {
    const result = await rescheduleMyBooking({ bookingId: ids.ownReschedule, newStartAt: slot(15).toISOString() });
    expect(result.serverError).toBeUndefined();
    const after = await getBooking(ids.ownReschedule);
    expect(after.startAt.toISOString()).toBe(slot(15).toISOString());
    expect(after.rescheduleCount).toBe(1);
  });
});

describe("posse: sem Member não vira acesso a dado alheio", () => {
  test("não cancela nem remarca reserva de outro cliente da mesma org", async () => {
    const before = await getBooking(ids.otherCustomers);
    const cancel = await cancelMyBooking({ bookingId: ids.otherCustomers });
    expect(cancel.serverError).toBe(NOT_FOUND);
    const reschedule = await rescheduleMyBooking({ bookingId: ids.otherCustomers, newStartAt: slot(16).toISOString() });
    expect(reschedule.serverError).toBe(NOT_FOUND);
    const after = await getBooking(ids.otherCustomers);
    expect(after.status).toBe("CONFIRMED");
    expect(after.startAt).toEqual(before.startAt);
    expect(after.rescheduleCount).toBe(0);
  });

  test("pelo host da org X não toca a própria reserva da org Y", async () => {
    const before = await getBooking(ids.orgY);
    as(users.customer, orgX.slug);
    const cancel = await cancelMyBooking({ bookingId: ids.orgY });
    expect(cancel.serverError).toBe(NOT_FOUND);
    const reschedule = await rescheduleMyBooking({ bookingId: ids.orgY, newStartAt: slot(16).toISOString() });
    expect(reschedule.serverError).toBe(NOT_FOUND);
    const after = await getBooking(ids.orgY);
    expect(after.status).toBe("CONFIRMED");
    expect(after.startAt).toEqual(before.startAt);
  });
});

describe("sessão de cliente continua sem acesso de staff", () => {
  test("cancelBookingAsStaff recusa e não altera a reserva", async () => {
    const result = await cancelBookingAsStaff({ bookingId: ids.otherCustomers });
    expect(result.serverError).toBe("Sem acesso a esta organização.");
    expect((await getBooking(ids.otherCustomers)).status).toBe("CONFIRMED");
  });

  test("settleLateCancelledDeposit recusa", async () => {
    const result = await settleLateCancelledDeposit({ bookingId: ids.ownCancel, decision: "refund" });
    expect(result.serverError).toBe("Sem acesso a esta organização.");
  });

  test("createBillingPortal recusa", async () => {
    const result = await createBillingPortal();
    expect(result.serverError).toBe("Sem acesso a esta organização.");
  });
});

describe("gate de disponibilidade da organização", () => {
  test.each([
    ["SUSPENDED", suspended.slug],
    ["CHURNED", churned.slug],
  ])("%s recusa action de cliente", async (_label, slug) => {
    as(users.customer, slug);
    const result = await customerProbe({});
    expect(result.serverError).toBe(UNAVAILABLE);
    expect(result.data).toBeUndefined();
  });

  test("trial grátis vencido: o cliente segue lendo/cancelando, mas não cria nem remarca reserva", async () => {
    as(users.customer, trialExpired.slug);
    const read = await customerProbe({});
    expect(read.serverError).toBeUndefined();
    expect(read.data).toBeDefined();
    const create = await customerBookingProbe({});
    expect(create.serverError).toBe(UNAVAILABLE);
    expect(create.data).toBeUndefined();
  });

  test("host sem tenant recusa", async () => {
    mocks.host = "localhost";
    const result = await customerProbe({});
    expect(result.serverError).toBe("Tenant não identificado.");
  });

  test("slug inexistente recusa", async () => {
    as(users.customer, `nao-existe-${suffix}`);
    const result = await customerProbe({});
    expect(result.serverError).toBe(UNAVAILABLE);
  });
});

describe("rate limit por usuário e org", () => {
  test("a 121ª chamada no minuto é recusada (chave customer-action:{userId}:{orgId})", async () => {
    mocks.checkRateLimit.mockImplementation(inMemoryRateLimit());
    as(users.rateLimited);
    const results = [];
    for (let i = 0; i < 121; i++) {
      results.push(await customerProbe({}));
    }
    expect(results.slice(0, 120).every((r) => r.serverError === undefined)).toBe(true);
    expect(results[120]?.serverError).toMatch(/Muitas tentativas/);
    expect(results[120]?.data).toBeUndefined();
    expect(mocks.checkRateLimit).toHaveBeenCalledWith(`customer-action:${users.rateLimited}:${orgX.id}`, {
      windowSeconds: 60,
      max: 120,
    });
  });
});

describe("sessão obrigatória", () => {
  test("sem sessão: Unauthorized", async () => {
    mocks.sessionUserId = "";
    const probe = await customerProbe({});
    expect(probe.serverError).toBe("Unauthorized");
    const cancel = await cancelMyBooking({ bookingId: ids.otherCustomers });
    expect(cancel.serverError).toBe("Unauthorized");
    expect((await getBooking(ids.otherCustomers)).status).toBe("CONFIRMED");
  });
});
