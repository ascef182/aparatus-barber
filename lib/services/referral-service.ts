import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";

const REFERRAL_CODE_LENGTH = 8;

/**
 * Plumbing mínima da indicação "Early-Access" (idea #79,
 * docs/marketing/plan.md §7, Move 1) — pedido informal, sem dashboard nem
 * comissão. O programa formal (idea #137, "two-sided referrals") só entra
 * em Q3+, com base retida; não é escopo deste módulo.
 *
 * `Referral` liga duas Organizations diferentes, então vive fora de
 * TENANT_MODELS/RLS (ver comentário no model, prisma/schema.prisma) —
 * tudo aqui usa `prisma` cru ou `runWithPlatformScope`, nunca `db`.
 */

function generateReferralCode(): string {
  return randomUUID().replace(/-/g, "").slice(0, REFERRAL_CODE_LENGTH).toUpperCase();
}

/**
 * Gera e persiste um código na primeira vez que é pedido — nunca no
 * momento da criação da org (a maioria nunca vai usar). Colisão de
 * `@unique` é astronomicamente improvável com 8 chars hex, mas uma
 * tentativa de retry mantém a função correta mesmo assim.
 */
export async function ensureReferralCode(organizationId: string): Promise<string> {
  const existing = await prisma.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { referralCode: true },
  });
  if (existing.referralCode) return existing.referralCode;

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateReferralCode();
    try {
      await prisma.organization.update({
        where: { id: organizationId },
        data: { referralCode: code },
      });
      return code;
    } catch (error) {
      const isUniqueViolation =
        error instanceof Error && "code" in error && error.code === "P2002";
      if (!isUniqueViolation) throw error;
    }
  }
  throw new Error("Não foi possível gerar um código de indicação único.");
}

export function getOrganizationByReferralCode(
  code: string,
): Promise<{ id: string } | null> {
  return prisma.organization.findUnique({
    where: { referralCode: code },
    select: { id: true },
  });
}

/**
 * Registra a indicação no cadastro de uma org nova — chamar FORA de
 * qualquer runWithTenant (ver app/_actions/create-organization.ts): uma
 * escrita em Referral com organizationId de duas orgs diferentes dentro de
 * um contexto de tenant ativo dispararia CrossTenantWriteError se Referral
 * estivesse em TENANT_MODELS, e mesmo não estando, é mais claro nunca
 * chamar isto de dentro de um runWithTenant.
 *
 * Auto-indicação é rejeitada (nunca deveria acontecer no fluxo real — a org
 * referida é sempre nova nesse ponto — mas a guarda fica na função, não só
 * no call site, porque é a invariante que importa, não como ela é chamada).
 * Código desconhecido é no-op silencioso: um `?ref=` inválido/expirado não
 * deve bloquear nem avisar quem está só tentando se cadastrar.
 */
export async function recordReferralIfPresent(
  referredOrganizationId: string,
  code: string | undefined,
): Promise<void> {
  if (!code) return;
  const referrer = await getOrganizationByReferralCode(code);
  if (!referrer) return;
  if (referrer.id === referredOrganizationId) return;

  await prisma.referral.create({
    data: {
      referrerOrganizationId: referrer.id,
      referredOrganizationId,
      code,
    },
  });
}

/** Marcação manual (SuperAdmin) — idempotente: já convertido, não refaz nada. */
export async function markReferralConverted(
  referralId: string,
  convertedByUserId: string,
): Promise<void> {
  await prisma.referral.updateMany({
    where: { id: referralId, convertedAt: null },
    data: { convertedAt: new Date(), convertedBy: convertedByUserId },
  });
}

export type ReferralListItem = {
  id: string;
  code: string;
  createdAt: Date;
  convertedAt: Date | null;
  referrerOrganization: { id: string; name: string };
  referredOrganization: { id: string; name: string };
};

/**
 * SuperAdmin apenas — cross-tenant por natureza. `prisma` cru não consulta
 * o AsyncLocalStorage de tenant (lib/tenant-context.ts) de forma alguma,
 * então não há bypass nenhum a fazer aqui; a fronteira real é o guard de
 * role em platformAdminActionClient (lib/safe-action.ts), não este client.
 */
export function listAllReferrals(): Promise<ReferralListItem[]> {
  return prisma.referral.findMany({
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      code: true,
      createdAt: true,
      convertedAt: true,
      referrerOrganization: { select: { id: true, name: true } },
      referredOrganization: { select: { id: true, name: true } },
    },
  });
}
