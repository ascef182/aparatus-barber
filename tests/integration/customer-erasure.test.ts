import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { runWithPlatformScope } from "@/lib/tenant-context";
import {
  ERASED_MESSAGE_BODY,
  ERASED_USER_MARKER,
  eraseCustomersForUser,
  exportCustomerDataForUser,
} from "@/lib/services/customer-service";

/**
 * Eliminação de dados do titular (LGPD, Art. 18, VI) contra um Postgres real,
 * com um cliente-controle no MESMO tenant para provar que ninguém mais é
 * afetado. Antes deste arquivo a eliminação não tinha nenhum teste.
 */

const uid = () => randomUUID().slice(0, 8);
const day = 24 * 60 * 60 * 1000;
const at = (days: number, hour: number) => {
  const d = new Date(Date.now() + days * day);
  d.setUTCHours(hour, 0, 0, 0);
  return d;
};

const users = { erased: randomUUID(), control: randomUUID(), failing: randomUUID(), staff: randomUUID() };
const orgA = { id: randomUUID(), slug: `era-a-${uid()}` };
const orgB = { id: randomUUID(), slug: `era-b-${uid()}` };
const orgIds = [orgA.id, orgB.id];
const ids: Record<string, string> = {};

async function seedOrg(org: { id: string }) {
  const location = await db.location.create({ data: { organizationId: org.id, name: "Filial", addressLine1: "Rua 1", postalCode: "01310-100", city: "São Paulo" } });
  const staff = await db.staff.create({ data: { organizationId: org.id, locationId: location.id, displayName: "Ana" } });
  const service = await db.service.create({ data: { organizationId: org.id, name: "Corte", durationMinutes: 30, priceInCents: 5000 } });
  return { location, staff, service };
}

beforeAll(async () => {
  await prisma.organization.createMany({
    data: [
      { id: orgA.id, name: "Erasure A", slug: orgA.slug },
      { id: orgB.id, name: "Erasure B", slug: orgB.slug },
    ],
  });
  await prisma.user.createMany({ data: Object.entries(users).map(([name, id]) => ({ id, name, email: `${id}@example.com` })) });

  await runWithPlatformScope(async () => {
    const a = await seedOrg(orgA);
    const b = await seedOrg(orgB);
    const customer = (organizationId: string, userId: string, label: string) =>
      db.customer.create({ data: { organizationId, userId, name: `Nome ${label}`, email: `${label}@example.com`, phone: "+5511999990000", notes: `nota ${label}`, tags: [`tag-${label}`] } });
    const erasedA = await customer(orgA.id, users.erased, "erased-a");
    const erasedB = await customer(orgB.id, users.erased, "erased-b");
    const control = await customer(orgA.id, users.control, "control");
    const failing = await customer(orgA.id, users.failing, "failing");
    Object.assign(ids, { erasedA: erasedA.id, erasedB: erasedB.id, control: control.id, failing: failing.id });

    const booking = (o: { id: string }, s: typeof a, customerId: string, hour: number, extra: Record<string, unknown>) =>
      db.booking.create({
        data: {
          organizationId: o.id, locationId: s.location.id, staffId: s.staff.id, serviceId: s.service.id, customerId,
          startAt: at(5, hour), endAt: new Date(at(5, hour).getTime() + 30 * 60_000), status: "CONFIRMED", priceInCents: 5000, ...extra,
        },
      });
    const bErased = await booking(orgA, a, erasedA.id, 9, { status: "CANCELLED", notes: "alergia a amônia", cancellationReason: "doença na família", cancelledBy: users.erased });
    const bErasedB = await booking(orgB, b, erasedB.id, 9, { notes: "nota em B" });
    const bControl = await booking(orgA, a, control.id, 11, { notes: "nota do controle", cancellationReason: "motivo do controle" });
    const bFailing = await booking(orgA, a, failing.id, 13, { notes: "nota de quem falha" });
    Object.assign(ids, { bErased: bErased.id, bErasedB: bErasedB.id, bControl: bControl.id, bFailing: bFailing.id });

    const attach = (o: { id: string }, bookingId: string, publicId: string) =>
      db.bookingAttachment.create({ data: { organizationId: o.id, bookingId, url: `https://res.cloudinary.com/x/${publicId}`, publicId } });
    await attach(orgA, bErased.id, "pub-erased-1");
    await attach(orgA, bErased.id, "pub-erased-2");
    await attach(orgB, bErasedB.id, "pub-erased-b");
    await attach(orgA, bControl.id, "pub-control");
    await attach(orgA, bFailing.id, "pub-failing");

    const conversation = async (o: { id: string }, customerId: string, customerUserId: string, label: string) => {
      const c = await db.conversation.create({ data: { organizationId: o.id, customerId } });
      await db.message.create({ data: { organizationId: o.id, conversationId: c.id, senderType: "CUSTOMER", senderUserId: customerUserId, body: `segredo do cliente ${label}` } });
      await db.message.create({ data: { organizationId: o.id, conversationId: c.id, senderType: "STAFF", senderUserId: users.staff, body: `a equipe sobre ${label}` } });
      return c.id;
    };
    Object.assign(ids, {
      convErased: await conversation(orgA, erasedA.id, users.erased, "erased"),
      convControl: await conversation(orgA, control.id, users.control, "control"),
    });
  });
});

afterAll(async () => {
  await runWithPlatformScope(async () => {
    await db.message.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.conversation.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.bookingAttachment.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.customer.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.service.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.staff.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.location.deleteMany({ where: { organizationId: { in: orgIds } } });
  });
  await prisma.user.deleteMany({ where: { id: { in: Object.values(users) } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.$disconnect();
});

const platform = <T>(work: () => Promise<T>) => runWithPlatformScope(work);

describe("falha ao apagar as fotos na Cloudinary: a eliminação inteira é abortada", () => {
  test("nada é anonimizado nem apagado, e o titular pode tentar de novo", async () => {
    const destroyImages = vi.fn().mockRejectedValue(new Error("Cloudinary fora do ar"));
    await expect(eraseCustomersForUser(users.failing, { destroyImages })).rejects.toThrow(/Cloudinary fora do ar/);
    expect(destroyImages).toHaveBeenCalledWith(["pub-failing"]);

    const customer = await platform(() => db.customer.findUniqueOrThrow({ where: { id: ids.failing! } }));
    expect(customer).toMatchObject({ name: "Nome failing", email: "failing@example.com", userId: users.failing, gdprErasedAt: null });
    expect((await platform(() => db.booking.findUniqueOrThrow({ where: { id: ids.bFailing! } }))).notes).toBe("nota de quem falha");
    expect(await platform(() => db.bookingAttachment.count({ where: { bookingId: ids.bFailing! } }))).toBe(1);
  });
});

describe("eliminação bem-sucedida", () => {
  const destroyImages = vi.fn().mockResolvedValue(undefined);
  let result: { organizationIds: string[] };

  beforeAll(async () => {
    result = await eraseCustomersForUser(users.erased, { destroyImages });
  });

  test("apaga na Cloudinary exatamente as fotos do titular, em todos os negócios, e nenhuma de outra pessoa", () => {
    expect(destroyImages).toHaveBeenCalledTimes(1);
    expect([...destroyImages.mock.calls[0]![0]].sort()).toEqual(["pub-erased-1", "pub-erased-2", "pub-erased-b"]);
  });

  test("informa os dois negócios afetados", () => {
    expect([...result.organizationIds].sort()).toEqual([...orgIds].sort());
  });

  test("o cadastro nos dois negócios perde nome, contato, notas, tags e o vínculo com o usuário", async () => {
    for (const id of [ids.erasedA!, ids.erasedB!]) {
      const customer = await platform(() => db.customer.findUniqueOrThrow({ where: { id } }));
      expect(customer).toMatchObject({ name: "ANONYMIZED", email: null, phone: null, notes: null, tags: [], userId: null });
      expect(customer.gdprErasedAt).toBeInstanceOf(Date);
    }
  });

  test("as reservas continuam (histórico e pagamento), sem as anotações nem o motivo de cancelamento, e sem apontar para o usuário", async () => {
    const erased = await platform(() => db.booking.findUniqueOrThrow({ where: { id: ids.bErased! } }));
    expect(erased).toMatchObject({ notes: null, cancellationReason: null, cancelledBy: ERASED_USER_MARKER, status: "CANCELLED", priceInCents: 5000 });
    expect((await platform(() => db.booking.findUniqueOrThrow({ where: { id: ids.bErasedB! } }))).notes).toBeNull();
  });

  test("as fotos do titular saem do banco, nos dois negócios", async () => {
    expect(await platform(() => db.bookingAttachment.count({ where: { bookingId: { in: [ids.bErased!, ids.bErasedB!] } } }))).toBe(0);
  });

  test("as mensagens perdem o conteúdo (as do titular e as da equipe sobre ele), mas a conversa e os horários ficam", async () => {
    const messages = await platform(() => db.message.findMany({ where: { conversationId: ids.convErased! }, orderBy: { createdAt: "asc" } }));
    expect(messages).toHaveLength(2);
    expect(messages.map((m) => m.body)).toEqual([ERASED_MESSAGE_BODY, ERASED_MESSAGE_BODY]);
    expect(messages.find((m) => m.senderType === "CUSTOMER")?.senderUserId).toBe(ERASED_USER_MARKER);
    expect(messages.find((m) => m.senderType === "STAFF")?.senderUserId).toBe(users.staff); // a equipe continua identificada
  });

  test("o cliente-controle do MESMO negócio não é tocado em nada", async () => {
    const control = await platform(() => db.customer.findUniqueOrThrow({ where: { id: ids.control! } }));
    expect(control).toMatchObject({ name: "Nome control", email: "control@example.com", phone: "+5511999990000", notes: "nota control", tags: ["tag-control"], userId: users.control, gdprErasedAt: null });
    expect(await platform(() => db.booking.findUniqueOrThrow({ where: { id: ids.bControl! } }))).toMatchObject({ notes: "nota do controle", cancellationReason: "motivo do controle" });
    expect(await platform(() => db.bookingAttachment.count({ where: { bookingId: ids.bControl! } }))).toBe(1);
    const messages = await platform(() => db.message.findMany({ where: { conversationId: ids.convControl! } }));
    expect(messages.map((m) => m.body).sort()).toEqual(["a equipe sobre control", "segredo do cliente control"]);
  });

  test("depois da eliminação o export do usuário não devolve mais nada, e repetir o pedido não faz nada nem chama a Cloudinary", async () => {
    expect(await exportCustomerDataForUser(users.erased)).toEqual([]);
    const again = vi.fn();
    expect(await eraseCustomersForUser(users.erased, { destroyImages: again })).toEqual({ organizationIds: [] });
    expect(again).not.toHaveBeenCalled();
  });
});

describe("usuário sem cadastro de cliente em nenhum negócio", () => {
  test("não faz nada", async () => {
    const destroyImages = vi.fn();
    expect(await eraseCustomersForUser(randomUUID(), { destroyImages })).toEqual({ organizationIds: [] });
    expect(destroyImages).not.toHaveBeenCalled();
  });
});
