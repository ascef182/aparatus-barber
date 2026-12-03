import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  ensureReferralCode,
  getOrganizationByReferralCode,
  listAllReferrals,
  markReferralConverted,
  recordReferralIfPresent,
} from "@/lib/services/referral-service";

/**
 * Referral liga duas Organizations (fora de TENANT_MODELS/RLS de
 * propósito — ver comentário no model, prisma/schema.prisma), então todo
 * setup/asserção aqui usa `prisma` cru, sem runWithTenant/runWithPlatformScope.
 */

const referrerOrg = { id: randomUUID(), slug: `ref-from-${randomUUID().slice(0, 8)}` };
const referredOrg = { id: randomUUID(), slug: `ref-to-${randomUUID().slice(0, 8)}` };
const unrelatedOrg = { id: randomUUID(), slug: `ref-other-${randomUUID().slice(0, 8)}` };
const superadminUserId = randomUUID();

beforeAll(async () => {
  await prisma.organization.createMany({
    data: [
      { id: referrerOrg.id, name: "Org Indicadora", slug: referrerOrg.slug },
      { id: referredOrg.id, name: "Org Indicada", slug: referredOrg.slug },
      { id: unrelatedOrg.id, name: "Org Sem Indicação", slug: unrelatedOrg.slug },
    ],
  });
});

afterAll(async () => {
  await prisma.referral.deleteMany({
    where: {
      referrerOrganizationId: { in: [referrerOrg.id, referredOrg.id, unrelatedOrg.id] },
    },
  });
  await prisma.organization.deleteMany({
    where: { id: { in: [referrerOrg.id, referredOrg.id, unrelatedOrg.id] } },
  });
  await prisma.$disconnect();
});

describe("ensureReferralCode", () => {
  test("gera um código na primeira chamada e devolve o mesmo código depois", async () => {
    const first = await ensureReferralCode(referrerOrg.id);
    expect(first).toMatch(/^[A-Z0-9]{8}$/);

    const second = await ensureReferralCode(referrerOrg.id);
    expect(second).toBe(first);
  });
});

describe("recordReferralIfPresent", () => {
  test("registra a indicação quando o código é válido", async () => {
    const code = await ensureReferralCode(referrerOrg.id);
    await recordReferralIfPresent(referredOrg.id, code);

    const referral = await prisma.referral.findUnique({
      where: { referredOrganizationId: referredOrg.id },
    });
    expect(referral?.referrerOrganizationId).toBe(referrerOrg.id);
    expect(referral?.code).toBe(code);
    expect(referral?.convertedAt).toBeNull();
  });

  test("código desconhecido é no-op silencioso, não lança e não cria nada", async () => {
    await expect(
      recordReferralIfPresent(unrelatedOrg.id, "CODIGO-INEXISTENTE"),
    ).resolves.toBeUndefined();

    const referral = await prisma.referral.findUnique({
      where: { referredOrganizationId: unrelatedOrg.id },
    });
    expect(referral).toBeNull();
  });

  test("sem código (undefined) também é no-op", async () => {
    await expect(recordReferralIfPresent(unrelatedOrg.id, undefined)).resolves.toBeUndefined();
    const referral = await prisma.referral.findUnique({
      where: { referredOrganizationId: unrelatedOrg.id },
    });
    expect(referral).toBeNull();
  });

  test("auto-indicação é rejeitada mesmo com um código válido", async () => {
    const code = await ensureReferralCode(unrelatedOrg.id);
    await recordReferralIfPresent(unrelatedOrg.id, code);

    const referral = await prisma.referral.findUnique({
      where: { referredOrganizationId: unrelatedOrg.id },
    });
    expect(referral).toBeNull();
  });
});

describe("getOrganizationByReferralCode", () => {
  test("resolve o código pra organização certa", async () => {
    const code = await ensureReferralCode(referrerOrg.id);
    const resolved = await getOrganizationByReferralCode(code);
    expect(resolved?.id).toBe(referrerOrg.id);
  });

  test("código desconhecido resolve pra null", async () => {
    expect(await getOrganizationByReferralCode("NAO-EXISTE")).toBeNull();
  });
});

describe("markReferralConverted", () => {
  test("marca convertido e é seguro chamar duas vezes (idempotente, sem duplicar)", async () => {
    const referral = await prisma.referral.findUniqueOrThrow({
      where: { referredOrganizationId: referredOrg.id },
    });

    await markReferralConverted(referral.id, superadminUserId);
    const afterFirst = await prisma.referral.findUniqueOrThrow({ where: { id: referral.id } });
    expect(afterFirst.convertedAt).not.toBeNull();
    expect(afterFirst.convertedBy).toBe(superadminUserId);

    // Segunda chamada não deve sobrescrever convertedAt (updateMany com
    // where convertedAt: null não bate em nada na segunda vez).
    await markReferralConverted(referral.id, randomUUID());
    const afterSecond = await prisma.referral.findUniqueOrThrow({ where: { id: referral.id } });
    expect(afterSecond.convertedAt?.getTime()).toBe(afterFirst.convertedAt?.getTime());
    expect(afterSecond.convertedBy).toBe(superadminUserId);

    const count = await prisma.referral.count({ where: { referredOrganizationId: referredOrg.id } });
    expect(count).toBe(1);
  });
});

describe("listAllReferrals", () => {
  test("inclui a indicação registrada com nomes das duas orgs", async () => {
    const all = await listAllReferrals();
    const match = all.find((r) => r.referredOrganization.id === referredOrg.id);
    expect(match).toBeDefined();
    expect(match?.referrerOrganization.name).toBe("Org Indicadora");
    expect(match?.referredOrganization.name).toBe("Org Indicada");
    expect(match?.convertedAt).not.toBeNull();
  });
});
