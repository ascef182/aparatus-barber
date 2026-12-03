import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { MissingTenantContextError, runWithPlatformScope, runWithTenant } from "@/lib/tenant-context";
import { listAgendaBookings } from "@/lib/services/agenda-service";
import { MAX_AGENDA_RANGE_DAYS } from "@/lib/agenda/range";

/**
 * A agenda é a tela com mais dados de cliente do produto. Estes testes rodam
 * contra o Postgres real (com a RLS aplicada) e provam, no caminho de leitura
 * que a tela usa de verdade, que: um tenant nunca enxerga reservas de outro
 * (mesmo com horários idênticos), um professional só vê o próprio staff
 * (fail-closed sem vínculo), as bordas da janela são respeitadas e nenhum
 * intervalo maior que o limite chega ao banco.
 */

const FROM = "2030-03-01T00:00:00.000Z";
const TO = "2030-04-01T00:00:00.000Z";
const at = (iso: string) => new Date(iso);

type Tenant = {
  id: string;
  slug: string;
  locationId: string;
  ana: string;
  bia: string;
  serviceId: string;
  customerId: string;
  ids: Record<string, string>;
};

const A: Tenant = blankTenant("A");
const B: Tenant = blankTenant("B");
const proUserId = randomUUID();
const proMemberId = randomUUID();
const loneProUserId = randomUUID();
const loneProMemberId = randomUUID();

function blankTenant(label: string): Tenant {
  return { id: randomUUID(), slug: `agenda-${label.toLowerCase()}-${randomUUID().slice(0, 8)}`, locationId: "", ana: "", bia: "", serviceId: "", customerId: "", ids: {} };
}

async function seedTenant(tenant: Tenant, label: string, bookings: { key: string; staff: "ana" | "bia"; startAt: string }[]) {
  await prisma.organization.create({ data: { id: tenant.id, name: `Agenda ${label}`, slug: tenant.slug } });
  await runWithPlatformScope(async () => {
    const location = await db.location.create({
      data: { organizationId: tenant.id, name: "Filial", addressLine1: "Rua 1", postalCode: "01310-100", city: "São Paulo" },
    });
    tenant.locationId = location.id;
    tenant.ana = (await db.staff.create({ data: { organizationId: tenant.id, locationId: location.id, displayName: `Ana ${label}` } })).id;
    tenant.bia = (await db.staff.create({ data: { organizationId: tenant.id, locationId: location.id, displayName: `Bia ${label}` } })).id;
    tenant.serviceId = (await db.service.create({ data: { organizationId: tenant.id, name: `Corte ${label}`, durationMinutes: 30, priceInCents: 5000 } })).id;
    tenant.customerId = (await db.customer.create({ data: { organizationId: tenant.id, name: `Cliente ${label}` } })).id;
    for (const booking of bookings) {
      const start = at(booking.startAt);
      const created = await db.booking.create({
        data: {
          organizationId: tenant.id,
          locationId: location.id,
          staffId: booking.staff === "ana" ? tenant.ana : tenant.bia,
          serviceId: tenant.serviceId,
          customerId: tenant.customerId,
          startAt: start,
          endAt: new Date(start.getTime() + 30 * 60_000),
          status: "CONFIRMED",
          priceInCents: 5000,
          discountInCents: 500,
          paymentReceivedInCents: 1500,
        },
      });
      tenant.ids[booking.key] = created.id;
    }
  });
}

beforeAll(async () => {
  // Os dois tenants têm reservas em HORÁRIOS IDÊNTICOS de propósito: se o
  // isolamento falhasse, a mistura apareceria em qualquer filtro por horário.
  await seedTenant(A, "A", [
    { key: "ana-1", staff: "ana", startAt: "2030-03-10T12:00:00.000Z" },
    { key: "bia-1", staff: "bia", startAt: "2030-03-11T12:00:00.000Z" },
    { key: "no-limite-inicial", staff: "ana", startAt: FROM },
    { key: "no-limite-final", staff: "ana", startAt: TO },
    // Termina às 23:30, antes do início da janela (a Ana não pode ter duas
    // reservas sobrepostas: o banco tem a constraint booking_no_overlap).
    { key: "antes", staff: "ana", startAt: "2030-02-28T23:00:00.000Z" },
  ]);
  await seedTenant(B, "B", [
    { key: "ana-1", staff: "ana", startAt: "2030-03-10T12:00:00.000Z" },
    { key: "bia-1", staff: "bia", startAt: "2030-03-11T12:00:00.000Z" },
  ]);

  await prisma.user.createMany({
    data: [
      { id: proUserId, name: "Profissional Ana", email: `pro-${proUserId}@example.com` },
      { id: loneProUserId, name: "Profissional sem staff", email: `lone-${loneProUserId}@example.com` },
    ],
  });
  await prisma.member.createMany({
    data: [
      { id: proMemberId, organizationId: A.id, userId: proUserId, role: "professional" },
      { id: loneProMemberId, organizationId: A.id, userId: loneProUserId, role: "professional" },
    ],
  });
  await runWithPlatformScope(async () => {
    await db.staff.update({ where: { id: A.ana }, data: { memberId: proMemberId } });
    // Anexo de referência, para provar o mapeamento do DTO.
    await db.bookingAttachment.create({
      data: { bookingId: A.ids["ana-1"]!, organizationId: A.id, url: "https://example.com/ref.jpg", publicId: "ref" },
    });
  });
});

afterAll(async () => {
  await runWithPlatformScope(async () => {
    for (const tenant of [A, B]) {
      // bookingAttachment é somente-inserção para a role de runtime (migration
      // 20260924130001 revoga UPDATE/DELETE de propósito): os anexos saem em
      // cascata quando a reserva é apagada.
      await db.booking.deleteMany({ where: { organizationId: tenant.id } });
      await db.customer.deleteMany({ where: { organizationId: tenant.id } });
      await db.service.deleteMany({ where: { organizationId: tenant.id } });
      await db.staff.deleteMany({ where: { organizationId: tenant.id } });
      await db.location.deleteMany({ where: { organizationId: tenant.id } });
    }
  });
  await prisma.member.deleteMany({ where: { id: { in: [proMemberId, loneProMemberId] } } });
  await prisma.user.deleteMany({ where: { id: { in: [proUserId, loneProUserId] } } });
  await prisma.organization.deleteMany({ where: { id: { in: [A.id, B.id] } } });
  await prisma.$disconnect();
});

const owner = { id: randomUUID(), role: "owner" };
const list = (tenant: Tenant, membership: { id: string; role: string } = owner, range = { fromISO: FROM, toISO: TO }) =>
  runWithTenant(tenant.id, () => listAgendaBookings(range, membership));
const idsOf = (rows: { id: string }[]) => rows.map((row) => row.id).sort();

describe("listAgendaBookings — isolamento entre tenants", () => {
  test("o tenant A recebe só as reservas dele, mesmo havendo reservas do B nos mesmos horários", async () => {
    const rows = await list(A);
    const expected = [A.ids["ana-1"]!, A.ids["bia-1"]!, A.ids["no-limite-inicial"]!].sort();
    expect(idsOf(rows)).toEqual(expected);
    const foreign = new Set(Object.values(B.ids));
    expect(rows.some((row) => foreign.has(row.id))).toBe(false);
  });

  test("o tenant B recebe só as dele (a simetria importa: um bug de filtro pode vazar em um sentido só)", async () => {
    const rows = await list(B);
    expect(idsOf(rows)).toEqual([B.ids["ana-1"]!, B.ids["bia-1"]!].sort());
    const foreign = new Set(Object.values(A.ids));
    expect(rows.some((row) => foreign.has(row.id))).toBe(false);
  });

  test("sem contexto de tenant a leitura falha fechada, em vez de devolver reservas de todos", async () => {
    await expect(listAgendaBookings({ fromISO: FROM, toISO: TO }, owner)).rejects.toBeInstanceOf(MissingTenantContextError);
  });
});

describe("listAgendaBookings — janela de datas", () => {
  test("início inclusivo, fim exclusivo, e nada de fora da janela", async () => {
    const rows = await list(A);
    expect(rows.map((row) => row.id)).toContain(A.ids["no-limite-inicial"]);
    expect(rows.map((row) => row.id)).not.toContain(A.ids["no-limite-final"]);
    expect(rows.map((row) => row.id)).not.toContain(A.ids["antes"]);
  });

  test("devolve em ordem cronológica", async () => {
    const rows = await list(A);
    const starts = rows.map((row) => row.startAt);
    expect(starts).toEqual([...starts].sort());
  });

  test(`rejeita intervalo maior que ${MAX_AGENDA_RANGE_DAYS} dias antes de consultar o banco`, async () => {
    await expect(list(A, owner, { fromISO: "2030-01-01T00:00:00.000Z", toISO: "2030-12-31T00:00:00.000Z" })).rejects.toThrow(/62/);
  });

  test("rejeita intervalo invertido", async () => {
    await expect(list(A, owner, { fromISO: TO, toISO: FROM })).rejects.toThrow();
  });
});

describe("listAgendaBookings — professional só vê o próprio staff", () => {
  test("professional vinculado à Ana vê as reservas dela e NÃO as da Bia (mesmo tenant)", async () => {
    const rows = await list(A, { id: proMemberId, role: "professional" });
    expect(idsOf(rows)).toEqual([A.ids["ana-1"]!, A.ids["no-limite-inicial"]!].sort());
    expect(rows.every((row) => row.staffId === A.ana)).toBe(true);
  });

  test("professional sem staff vinculado não vê nada (fail-closed, nunca o tenant inteiro)", async () => {
    const rows = await list(A, { id: loneProMemberId, role: "professional" });
    expect(rows).toEqual([]);
  });

  test("manager e receptionist veem o tenant inteiro, por design", async () => {
    for (const role of ["manager", "receptionist", "owner"]) {
      const rows = await list(A, { id: randomUUID(), role });
      expect(rows, role).toHaveLength(3);
    }
  });

  test("um membership do tenant A usado no tenant B não revela nada do A (RLS + escopo)", async () => {
    const rows = await list(B, { id: proMemberId, role: "professional" });
    expect(rows).toEqual([]);
  });
});

describe("listAgendaBookings — formato devolvido à tela", () => {
  test("traz nomes, valores e fotos de referência corretos", async () => {
    const rows = await list(A);
    const row = rows.find((r) => r.id === A.ids["ana-1"])!;
    expect(row).toMatchObject({
      customer: "Cliente A",
      service: "Corte A",
      staff: "Ana A",
      staffId: A.ana,
      status: "CONFIRMED",
      priceInCents: 5000,
      discountInCents: 500,
      paymentReceivedInCents: 1500,
      startAt: "2030-03-10T12:00:00.000Z",
      endAt: "2030-03-10T12:30:00.000Z",
      referencePhotoUrls: ["https://example.com/ref.jpg"],
    });
    expect(rows.find((r) => r.id === A.ids["bia-1"])?.referencePhotoUrls).toEqual([]);
  });
});
