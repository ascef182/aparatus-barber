"use server";
import { APIError } from "better-auth";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { ActionError, authActionClient } from "@/lib/safe-action";
import { db } from "@/lib/db";
import { createLocation } from "@/lib/services/location-service";
import { runWithTenant } from "@/lib/tenant-context";
import {
  getOrganizationByStripeSubscriptionId,
  updateSubscriptionFromStripe,
} from "@/lib/services/organization-service";
import { retrieveClaimableCheckoutSession } from "@/lib/services/subscription-claim-service";
import { getStripe } from "@/lib/stripe";
import { logAuditEvent } from "@/lib/services/audit-service";
import {
  countOtherOrganizationsForVisitor,
  recordDeviceFingerprint,
} from "@/lib/services/fingerprint-service";
import { ensureMfaGracePeriod } from "@/lib/services/member-service";
import { upsertImpressum } from "@/lib/services/impressum-service";
import { DPA_VERSION } from "@/lib/legal/data-processing";
import { checkRateLimit, getClientIp, hashIpAddress } from "@/lib/rate-limit";
import { recordReferralIfPresent } from "@/lib/services/referral-service";

import { createOrganizationInputSchema } from "./create-organization.schema";
/**
 * Cria a Organization + filial padrão E, no mesmo passo, reivindica a
 * assinatura Stripe iniciada antes do cadastro (funil pay -> sign up ->
 * onboarding). O Checkout Session é revalidado 100% server-side aqui —
 * nunca confiamos em plano/e-mail vindos do cliente.
 */
export const createOrganization = authActionClient
  .inputSchema(createOrganizationInputSchema)
  .action(
    async ({
      parsedInput: {
        name,
        category,
        slug,
        addressLine1,
        postalCode,
        city,
        sessionId,
        intendedPlan,
        phone,
        description,
        legalName,
        representedBy,
        contactEmail,
        country,
        registerCourt,
        registerNumber,
        vatId,
        visitorId,
        referralCode,
      },
      ctx,
    }) => {
      let claim: Awaited<ReturnType<typeof retrieveClaimableCheckoutSession>> =
        null;
      if (sessionId) {
        claim = await retrieveClaimableCheckoutSession(sessionId);
        if (!claim) {
          throw new ActionError(
            "Sessão de pagamento inválida ou expirada. Escolha um plano novamente.",
          );
        }
        if (claim.email.toLowerCase() !== ctx.user.email.toLowerCase()) {
          throw new ActionError("Esta assinatura foi paga com outro e-mail.");
        }
        const alreadyClaimed = await getOrganizationByStripeSubscriptionId(
          claim.stripeSubscriptionId,
        );
        if (alreadyClaimed) {
          throw new ActionError(
            "Esta assinatura já está vinculada a uma conta. Faça login.",
          );
        }
      }

      let organization;
      try {
        // Cria organization + member owner via plugin do Better Auth.
        organization = await auth.api.createOrganization({
          body: { name, slug },
          headers: await headers(),
        });
      } catch (error) {
        if (error instanceof APIError) {
          throw new ActionError(
            error.message || "Não foi possível criar a organização.",
          );
        }
        throw error;
      }
      if (!organization) {
        throw new ActionError("Não foi possível criar a organização.");
      }

      {
        const { prisma } = await import("@/lib/prisma");
        await prisma.organization.update({
          where: { id: organization.id },
          data: { category },
        });
      }

      // Fora de qualquer runWithTenant de propósito: Referral liga duas
      // Organizations diferentes, e uma escrita assim dentro de um tenant
      // context (se Referral estivesse em TENANT_MODELS) dispararia
      // CrossTenantWriteError. Rate limit por IP — não há oracle que
      // distinga código válido/invalido na resposta, mas ainda assim limita
      // tentativas de enumeração por força bruta.
      if (referralCode) {
        const { allowed } = await checkRateLimit(
          `signup-referral:${hashIpAddress(await getClientIp())}`,
          { windowSeconds: 3600, max: 20 },
        );
        if (allowed) {
          await recordReferralIfPresent(organization.id, referralCode);
        }
      }

      if (claim) {
        await updateSubscriptionFromStripe(organization.id, {
          plan: claim.plan,
          stripeSubscriptionId: claim.stripeSubscriptionId,
          stripeCustomerId: claim.stripeCustomerId,
          status: claim.subscriptionStatus,
          currentPeriodEnd: claim.currentPeriodEnd,
          trialEndsAt: claim.trialEndsAt,
          gracePeriodEndsAt: null,
        });
        // A subscription pré-cadastro (start-plan-checkout.ts) nasce sem
        // organizationId no metadata Stripe — sem esse backfill, eventos de
        // cancelamento/past_due do webhook de billing nunca desatualizariam
        // o acesso desta org (o fallback por stripeSubscriptionId no webhook
        // é a segunda camada de defesa para isso, não a única).
        await getStripe().subscriptions.update(claim.stripeSubscriptionId, {
          metadata: { organizationId: organization.id, plan: claim.plan },
        });
      }
      // Sem claim (cadastro grátis via /sign-up): a Organization fica nos
      // defaults do Prisma (status/subscriptionStatus=TRIALING, sem
      // stripeSubscriptionId) — isFreeTrialExpired() passa a contar os
      // 7 dias de graça a partir de createdAt. Se veio um plano escolhido
      // na landing, grava só como "intenção" (subscriptionPlan), sem
      // nenhuma cobrança — a assinatura Stripe de verdade só é criada
      // depois, quando o dono assina em /dashboard/billing.
      else if (intendedPlan) {
        const { prisma } = await import("@/lib/prisma");
        await prisma.organization.update({
          where: { id: organization.id },
          data: { subscriptionPlan: intendedPlan },
        });
      }

      await ensureMfaGracePeriod(organization.id, ctx.user.id);

      const requestHeaders = await headers();
      const clientIpHash = hashIpAddress(await getClientIp());
      // Location + dados da empresa + audit logs commitam ou falham juntos:
      // uma Organization nunca nasce pela metade.
      try {
        await runWithTenant(organization.id, () =>
          db.$transaction(async (tx) => {
            await createLocation(
              {
                name,
                addressLine1,
                postalCode,
                city,
                countryCode: country,
                phone,
                description,
              },
              tx,
            );
            const impressum = await upsertImpressum(
              {
                legalName,
                addressLine1,
                postalCode,
                city,
                country,
                representedBy,
                phone,
                email: contactEmail,
                registerCourt,
                registerNumber,
                vatId,
              },
              ctx.user.id,
              tx,
            );
            await logAuditEvent(
              {
                actorId: ctx.user.id,
                entity: "Organization",
                entityId: organization.id,
                action: "DPA_ACCEPTED",
                metadata: {
                  version: DPA_VERSION,
                  ipHash: clientIpHash,
                  userAgent: requestHeaders.get("user-agent"),
                },
              },
              tx,
            );
            if (visitorId) {
              await recordDeviceFingerprint(
                {
                  organizationId: organization.id,
                  visitorId,
                  context: "SIGNUP",
                  ipHash: clientIpHash,
                  userAgent: requestHeaders.get("user-agent") ?? undefined,
                },
                tx,
              );
              // Só sinaliza (não bloqueia) — dispositivos compartilhados
              // (NAT, coworking) ou donos com várias filiais geram falso
              // positivo legítimo.
              const otherOrgs = await countOtherOrganizationsForVisitor(
                visitorId,
                organization.id,
                tx,
              );
              if (otherOrgs >= 2) {
                await logAuditEvent(
                  {
                    entity: "Organization",
                    entityId: organization.id,
                    action: "SIGNUP_DEVICE_REUSE_DETECTED",
                    metadata: { visitorId, otherOrganizationsCount: otherOrgs },
                  },
                  tx,
                );
              }
            }
            await logAuditEvent(
              {
                actorId: ctx.user.id,
                entity: "TenantImpressum",
                entityId: impressum.id,
                action: "IMPRESSUM_UPDATED",
              },
              tx,
            );
          }),
        );
      } catch (error) {
        // Organization + assinatura Stripe já existem neste ponto (não dá
        // pra desfazer o Better Auth/Stripe aqui) — loga com organizationId
        // explícito (platform scope) pra ficar descobrível, já que fica sem
        // Location/Impressum e o retry do wizard (mesmo slug) é o caminho de
        // recuperação real para o usuário.
        await logAuditEvent({
          organizationId: organization.id,
          actorId: ctx.user.id,
          entity: "Organization",
          entityId: organization.id,
          action: "ONBOARDING_FAILED",
          metadata: { message: String(error) },
        });
        throw error;
      }

      return { id: organization.id, slug: organization.slug };
    },
  );
