import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { runWithPlatformScope, runWithTenant } from "@/lib/tenant-context";
import { getImpressum, upsertImpressum } from "@/lib/services/impressum-service";
import { createLocation } from "@/lib/services/location-service";

/**
 * Dados da empresa (TenantImpressum) contra um Postgres real, com RLS:
 * criar/atualizar, isolamento entre negócios e a gravação conjunta com a
 * filial feita no onboarding. A validação do CNPJ fica nos testes dos schemas
 * (tests/unit/company-tax-id.test.ts) e no E2E (tests/e2e/company-details.spec.ts).
 */

const orgA = { id: randomUUID(), slug: `empresa-a-${randomUUID().slice(0, 8)}` };
const orgB = { id: randomUUID(), slug: `empresa-b-${randomUUID().slice(0, 8)}` };
const orgIds = [orgA.id, orgB.id];

const address = { addressLine1: "Rua das Flores, 100", postalCode: "01310-100", city: "São Paulo" };

beforeAll(async () => {
  await prisma.organization.createMany({
    data: [
      { id: orgA.id, name: "Empresa A", slug: orgA.slug },
      { id: orgB.id, name: "Empresa B", slug: orgB.slug },
    ],
  });
});

afterAll(async () => {
  await runWithPlatformScope(async () => {
    await db.tenantImpressum.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.location.deleteMany({ where: { organizationId: { in: orgIds } } });
  });
  await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.$disconnect();
});

describe("upsertImpressum / getImpressum", () => {
  test("negócio sem dados cadastrados devolve null", async () => {
    expect(await runWithTenant(orgA.id, getImpressum)).toBeNull();
  });

  test("cria na primeira chamada e atualiza na segunda (mesmo registro), com CNPJ", async () => {
    const first = await runWithTenant(orgA.id, () =>
      upsertImpressum({ legalName: "Barbearia Exemplo LTDA", ...address, vatId: "34.496.827/0001-50" }, "user-1"),
    );
    expect(first.country).toBe("BR"); // o padrão do banco é Brasil
    expect(first.vatId).toBe("34.496.827/0001-50");

    const second = await runWithTenant(orgA.id, () =>
      upsertImpressum({ legalName: "Barbearia Exemplo ME", ...address, vatId: "11.222.333/0001-81" }, "user-2"),
    );
    expect(second.id).toBe(first.id);
    expect(second).toMatchObject({ legalName: "Barbearia Exemplo ME", vatId: "11.222.333/0001-81", updatedBy: "user-2" });
    expect(await runWithPlatformScope(() => db.tenantImpressum.count({ where: { organizationId: orgA.id } }))).toBe(1);
  });

  test("um negócio nunca enxerga nem altera os dados do outro", async () => {
    await runWithTenant(orgB.id, () => upsertImpressum({ legalName: "Empresa B LTDA", ...address }, "user-b"));
    const seenByA = await runWithTenant(orgA.id, getImpressum);
    const seenByB = await runWithTenant(orgB.id, getImpressum);
    expect(seenByA?.legalName).toBe("Barbearia Exemplo ME");
    expect(seenByB?.legalName).toBe("Empresa B LTDA");
    expect(seenByB?.vatId).toBeNull();
  });
});

/**
 * Mesma passada que app/_actions/create-organization.ts faz no onboarding:
 * filial (com telefone e descrição do passo 2) e dados da empresa juntos.
 */
describe("onboarding: filial e dados da empresa na mesma passada", () => {
  test("grava os dois, com o telefone e a descrição na filial", async () => {
    const org = { id: randomUUID(), slug: `onboard-${randomUUID().slice(0, 8)}` };
    await prisma.organization.create({ data: { id: org.id, name: "Nova Barbearia", slug: org.slug } });
    try {
      await runWithTenant(org.id, async () => {
        await createLocation({ name: "Nova Barbearia", ...address, countryCode: "BR", phone: "+55 11 93620-5799", description: "Cortes modernos no centro." });
        await upsertImpressum({ legalName: "Nova Barbearia LTDA", ...address, country: "BR", vatId: "34.496.827/0001-50" }, "owner-1");
      });
      const location = await runWithPlatformScope(() => db.location.findFirstOrThrow({ where: { organizationId: org.id } }));
      expect(location).toMatchObject({ countryCode: "BR", phone: "+55 11 93620-5799", description: "Cortes modernos no centro." });
      expect((await runWithTenant(org.id, getImpressum))?.vatId).toBe("34.496.827/0001-50");
    } finally {
      await runWithPlatformScope(async () => {
        await db.tenantImpressum.deleteMany({ where: { organizationId: org.id } });
        await db.location.deleteMany({ where: { organizationId: org.id } });
      });
      await prisma.organization.delete({ where: { id: org.id } });
    }
  });
});
