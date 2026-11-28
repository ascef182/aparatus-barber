import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({ host: "", sessionUserId: "" }));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: mocks.host }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: async () => ({
        user: { id: mocks.sessionUserId, name: "U", email: "u@example.com", twoFactorEnabled: true, role: "user" },
        session: { id: "s" },
      }),
    },
  },
}));

import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { runWithPlatformScope } from "@/lib/tenant-context";
import { createStaff, updateStaff } from "@/app/_actions/manage-operations";

/**
 * Trava de plano no cadastro e na reativação de profissionais. Só staff
 * ATIVO conta (mesma regra da trava de downgrade no checkout): senão um
 * trial desativa 5, contrata Solo e reativa os 5 depois.
 */

const suffix = randomUUID().slice(0, 8);
const org = { id: randomUUID(), slug: `spl-${suffix}` };
const ownerId = randomUUID();
let locationId: string;
let serviceId: string;
const LIMIT_MESSAGE = "O limite de profissionais do seu plano foi atingido.";

beforeAll(async () => {
  await prisma.organization.create({ data: { ...org, name: "Plan Limit Org" } });
  await prisma.user.create({ data: { id: ownerId, name: "U", email: `${ownerId}@example.com` } });
  await prisma.member.create({ data: { id: randomUUID(), organizationId: org.id, userId: ownerId, role: "owner" } });
  await runWithPlatformScope(async () => {
    const location = await db.location.create({
      data: { organizationId: org.id, name: "Filial", addressLine1: "Rua 1", postalCode: "00000", city: "SP" },
    });
    locationId = location.id;
    const service = await db.service.create({
      data: { organizationId: org.id, name: "Corte", durationMinutes: 30, priceInCents: 3000 },
    });
    serviceId = service.id;
  });
});

afterAll(async () => {
  await runWithPlatformScope(async () => {
    await db.staffService.deleteMany({ where: { organizationId: org.id } });
    await db.staff.deleteMany({ where: { organizationId: org.id } });
    await db.service.deleteMany({ where: { organizationId: org.id } });
    await db.location.deleteMany({ where: { organizationId: org.id } });
  });
  await prisma.member.deleteMany({ where: { organizationId: org.id } });
  await prisma.user.deleteMany({ where: { id: ownerId } });
  await prisma.organization.deleteMany({ where: { id: org.id } });
  await prisma.$disconnect();
});

beforeEach(async () => {
  mocks.host = `${org.slug}.${process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localhost:3000"}`;
  mocks.sessionUserId = ownerId;
  await runWithPlatformScope(async () => {
    await db.staffService.deleteMany({ where: { organizationId: org.id } });
    await db.staff.deleteMany({ where: { organizationId: org.id } });
  });
  await prisma.organization.update({ where: { id: org.id }, data: { subscriptionPlan: null } });
});
afterEach(() => vi.clearAllMocks());

async function seedStaff(active: number, inactive = 0) {
  const rows = [
    ...Array.from({ length: active }, (_, i) => ({ displayName: `Ativo ${i}`, isActive: true })),
    ...Array.from({ length: inactive }, (_, i) => ({ displayName: `Inativo ${i}`, isActive: false })),
  ];
  return runWithPlatformScope(async () => {
    const created = [];
    for (const row of rows) {
      created.push(await db.staff.create({ data: { organizationId: org.id, locationId, ...row } }));
    }
    return created;
  });
}

const setPlan = (subscriptionPlan: "SOLO" | "EQUIPE" | null) =>
  prisma.organization.update({ where: { id: org.id }, data: { subscriptionPlan } });
const activeCount = () =>
  runWithPlatformScope(() => db.staff.count({ where: { organizationId: org.id, isActive: true } }));
const newStaffInput = () => ({ displayName: "Novo", locationId, serviceIds: [serviceId] });

describe("trava de plano para profissionais", () => {
  test("exploit: trial desativa 5, contrata Solo e não consegue reativar os 5", async () => {
    const staff = await seedStaff(6);
    for (const s of staff.slice(1)) {
      const r = await updateStaff({ id: s.id, isActive: false });
      expect(r?.serverError).toBeUndefined();
    }
    await setPlan("SOLO");
    for (const s of staff.slice(1)) {
      const r = await updateStaff({ id: s.id, isActive: true });
      expect(r?.serverError).toBe(LIMIT_MESSAGE);
    }
    expect(await activeCount()).toBe(1);
  });

  test("criar no limite é recusado", async () => {
    await seedStaff(3);
    await setPlan("EQUIPE");
    const result = await createStaff(newStaffInput());
    expect(result?.serverError).toBe(LIMIT_MESSAGE);
    expect(await activeCount()).toBe(3);
  });

  test("profissionais desativados não contam no cadastro", async () => {
    await seedStaff(2, 4);
    await setPlan("EQUIPE");
    const result = await createStaff(newStaffInput());
    expect(result?.serverError).toBeUndefined();
    expect(await activeCount()).toBe(3);
  });

  test("reativar no limite é recusado", async () => {
    const [, , , inactive] = await seedStaff(3, 1);
    await setPlan("EQUIPE");
    const result = await updateStaff({ id: inactive.id, isActive: true });
    expect(result?.serverError).toBe(LIMIT_MESSAGE);
    const row = await runWithPlatformScope(() => db.staff.findUniqueOrThrow({ where: { id: inactive.id } }));
    expect(row.isActive).toBe(false);
  });

  test("reativar abaixo do limite é permitido", async () => {
    const [, , inactive] = await seedStaff(2, 1);
    await setPlan("EQUIPE");
    const result = await updateStaff({ id: inactive.id, isActive: true });
    expect(result?.serverError).toBeUndefined();
    expect(await activeCount()).toBe(3);
  });

  test("editar um profissional já ativo no limite (isActive: true repetido) não é bloqueado", async () => {
    const [first] = await seedStaff(3);
    await setPlan("EQUIPE");
    const result = await updateStaff({ id: first.id, isActive: true, displayName: "Renomeado" });
    expect(result?.serverError).toBeUndefined();
  });
});
