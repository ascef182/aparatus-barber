import { randomUUID } from "node:crypto";
import * as Sentry from "@sentry/nextjs";
import { createSafeActionClient } from "next-safe-action";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { hasPermission, type PermissionCheck } from "@/lib/auth/permissions";
import {
  getOrganizationBySlug,
  isFreeTrialExpired,
} from "@/lib/services/organization-service";
import {
  ensureMfaGracePeriod,
  getMembership,
} from "@/lib/services/member-service";
import { findOrCreateCustomerForUser } from "@/lib/services/customer-service";
import { resolveTenantSlug } from "@/lib/tenant-host";
import { runWithPlatformScope, runWithTenant } from "@/lib/tenant-context";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { logger, runWithRequestContext } from "@/lib/logger";
import { sanitizeError } from "@/lib/error-sanitizer";

/** Erro de negócio cuja mensagem pode ser exibida ao usuário. */
export class ActionError extends Error {}

const baseActionClient = createSafeActionClient({
  handleServerError(error) {
    if (error instanceof ActionError) {
      return error.message;
    }
    // Sanitiza o erro UMA vez e usa a mesma versão no log e no Sentry: a
    // mensagem de um erro de banco ou de validação pode trazer e-mail, telefone
    // ou valores digitados, e o log vai para um serviço externo.
    const sanitized = sanitizeError(
      error instanceof Error ? error : new Error(String(error)),
    );
    logger().error({ err: sanitized }, "Unexpected server action error");
    Sentry.captureException(sanitized);
    return "Erro interno. Tente novamente.";
  },
});

/** requestId gerado uma vez por invocação de action, propagado via ALS
 * (lib/logger.ts) para todo log emitido durante essa execução. */
export const actionClient = baseActionClient.use(({ next }) =>
  // Stryker disable next-line ObjectLiteral: equivalente. O next-safe-action mescla o contexto que o cliente anterior já montou; este objeto repete o que já está lá.
  runWithRequestContext({ requestId: randomUUID() }, () => next({ ctx: {} })),
);

/**
 * Cliente para actions que exigem usuário autenticado.
 * Sessão resolvida uma única vez aqui — actions não chamam auth.api.getSession.
 */
export const authActionClient = actionClient.use(async ({ next }) => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    throw new ActionError("Unauthorized");
  }
  return next({ ctx: { user: session.user, session: session.session } });
});

/**
 * Ações públicas do subdomínio do tenant, sem sessão de cliente. Rate
 * limitado por IP+tenant — protege o wizard público de agendamento (e o
 * checkout que ele dispara) contra abuso de criação de holds.
 */
/**
 * Organização do HOST (subdomínio), nunca de input, aberta ao público
 * final: recusa org inexistente, SUSPENDED/CHURNED e trial grátis vencido.
 * Compartilhado pelo wizard público e pela área de conta do cliente.
 */
async function resolveCustomerFacingOrganization({ allowExpiredTrial = false } = {}) {
  const slug = resolveTenantSlug((await headers()).get("host"));
  if (!slug) throw new ActionError("Tenant não identificado.");
  const organization = await getOrganizationBySlug(slug);
  if (
    !organization ||
    organization.status === "SUSPENDED" ||
    organization.status === "CHURNED" ||
    (!allowExpiredTrial && isFreeTrialExpired(organization))
  ) {
    throw new ActionError("Organização indisponível.");
  }
  return organization;
}

export const publicTenantActionClient = actionClient.use(async ({ next }) => {
  const organization = await resolveCustomerFacingOrganization();
  const ip = await getClientIp();
  const { allowed } = await checkRateLimit(
    `public-tenant-action:${ip}:${organization.id}`,
    {
      windowSeconds: 60,
      max: 20,
    },
  );
  if (!allowed)
    throw new ActionError(
      "Muitas tentativas. Aguarde um minuto e tente novamente.",
    );
  return runWithTenant(organization.id, () => next({ ctx: { organization } }));
});

/**
 * Base de todo cliente que roda dentro de um tenant: usuário autenticado +
 * organização resolvida do HOST (subdomínio), nunca de input do cliente, +
 * contexto de tenant (AsyncLocalStorage) ativado para o escopo do banco. Ver
 * plano de reestruturação, seções 2 e 5.
 *
 * NÃO exige vínculo com a equipe: quem decide isso é o cliente derivado.
 * tenantActionClient exige membership (equipe); customerActionClient não
 * (cliente final). Antes, o cliente final era construído sobre
 * tenantActionClient e por isso era recusado em toda action com "Sem acesso a
 * esta organização" (tests/integration/safe-action-gates.test.ts).
 */
const tenantScopedClient = ({ allowChurned = false } = {}) => authActionClient.use(async ({ next }) => {
  const slug = resolveTenantSlug((await headers()).get("host"));
  if (!slug) {
    throw new ActionError("Tenant não identificado.");
  }
  const organization = await getOrganizationBySlug(slug);
  if (
    !organization ||
    organization.status === "SUSPENDED" ||
    (!allowChurned && organization.status === "CHURNED")
  ) {
    throw new ActionError("Organização indisponível.");
  }
  return runWithTenant(organization.id, () => next({ ctx: { organization } }));
});

/**
 * Cliente para actions da EQUIPE do tenant.
 *
 * **Segurança (Session Fixation Prevention):** O usuário pode ter uma sessão
 * válida de um tenant diferente. Validamos que a organização resoluta do host
 * corresponde ao membership — previne roubo de sessão cross-subdomain se um
 * atacante conseguir a sessão do usuário de org A e a redireciona para org B.
 */
const teamClient = (options: { allowChurned?: boolean } = {}) =>
  tenantScopedClient(options).use(async ({ next, ctx }) => {
    const membership = await getMembership(ctx.organization.id, ctx.user.id);
    if (!membership) {
      throw new ActionError("Sem acesso a esta organização.");
    }
    // Stryker disable next-line ObjectLiteral: equivalente. O next-safe-action mescla o contexto que o cliente anterior já montou; este objeto repete o que já está lá.
    return next({ ctx: { membership } });
  });

export const tenantActionClient = teamClient();

/**
 * Cliente para actions de staff do tenant (dashboard), exigindo membership
 * com a permissão dada. Ex.: staffActionClient({ service: ["manage"] }).
 *
 * Mesmo gate de MFA de app/(protected)/dashboard/layout.tsx, mas aqui — sem
 * isso, o redirect da página é só cosmético: um owner/superadmin sem 2FA
 * passado o prazo de graça ainda conseguiria invocar a action direto (POST),
 * já que a UI só esconde os botões, não bloqueia o endpoint. O fluxo de
 * ativar 2FA em si não passa por este client (vai direto no Better Auth via
 * authClient.twoFactor.*), então essa trava não pode travar quem está
 * tentando justamente resolver a pendência.
 */
export function staffActionClient(permission: PermissionCheck) {
  return withPermission(tenantActionClient, permission);
}

/**
 * Cliente das actions que LEVAM AO PAGAMENTO (checkout e portal do Stripe).
 * Mesmas travas de staffActionClient({ billing: ["manage"] }), com uma
 * diferença: aceita negócio CHURNED, senão quem cancelou nunca consegue voltar
 * a pagar. SUSPENDED (decisão da plataforma) continua recusado.
 */
export const billingActionClient = withPermission(teamClient({ allowChurned: true }), { billing: ["manage"] });

function withPermission(base: typeof tenantActionClient, permission: PermissionCheck) {
  return base.use(async ({ next, ctx }) => {
    const membership = await getMembership(ctx.organization.id, ctx.user.id);
    if (!membership || !hasPermission(membership.role, permission)) {
      throw new ActionError("Sem permissão para esta ação.");
    }
    const needsMfaSetup =
      (membership.role === "owner" || ctx.user.role === "superadmin") &&
      !ctx.user.twoFactorEnabled;
    if (needsMfaSetup) {
      const deadline =
        membership.mfaGracePeriodEndsAt ??
        (await ensureMfaGracePeriod(ctx.organization.id, ctx.user.id));
      if (deadline && deadline < new Date()) {
        throw new ActionError(
          "Ative a autenticação em duas etapas para continuar (prazo de graça expirado).",
        );
      }
    }
    // Stryker disable next-line ObjectLiteral: equivalente. O next-safe-action mescla o contexto que o cliente anterior já montou; este objeto repete o que já está lá.
    return next({ ctx: { membership } });
  });
}

/**
 * Cliente para actions de staff que ESCREVEM dado de negócio (criar/editar
 * serviço, staff, cliente, convite, configurações, Stripe Connect...).
 * Composto sobre staffActionClient: além da RBAC, bloqueia quando a
 * organização nunca assinou e passou do período de teste grátis (ver
 * isFreeTrialExpired) — independente da RBAC, é um segundo gate ortogonal.
 * Leituras continuam em staffActionClient normal, sem essa trava.
 */
export function staffWriteActionClient(permission: PermissionCheck) {
  return staffActionClient(permission).use(async ({ next, ctx }) => {
    if (isFreeTrialExpired(ctx.organization)) {
      throw new ActionError(
        "Seu período de teste gratuito de 7 dias terminou. Assine um plano para continuar.",
      );
    }
    // Stryker disable next-line ObjectLiteral: equivalente. O next-safe-action mescla o contexto que o cliente anterior já montou; este objeto repete o que já está lá.
    return next({ ctx });
  });
}

/**
 * Cliente para a área de conta do cliente final ({slug}.{root}/account).
 * A identidade aqui é um Customer, não um Member: o cadastro do cliente
 * (app/t/[slug]/account/sign-in) é um signUp puro do Better Auth, e Member
 * só nasce em createOrganization (owner) ou acceptInvitation (staff). Por
 * isso este client compõe sobre authActionClient, e NÃO sobre
 * tenantActionClient (que exige Member e recusaria todo cliente real).
 *
 * Segurança:
 * - Sessão obrigatória (authActionClient).
 * - Tenant SEMPRE do host, nunca do input, com o mesmo gate de
 *   disponibilidade do wizard público (resolveCustomerFacingOrganization).
 * - O User é global e pode ser cliente de qualquer org (um Customer por
 *   org). O risco de session fixation que justifica a checagem de
 *   membership no staff (sessão de A usada no subdomínio de B virar acesso
 *   ao dashboard de B) não existe aqui: entrar pelo host de B só resolve o
 *   Customer DESTE usuário em B, e todo acesso a dado é filtrado por esse
 *   customerId (assertOwned / where: { customerId }). Nada de staff é
 *   alcançável: staffActionClient/tenantActionClient seguem exigindo Member.
 * - O Customer vem de findOrCreateCustomerForUser com o usuário da sessão,
 *   nunca por e-mail ou id do input (mesmo risco de spoofing que
 *   findOrCreateGuestCustomer evita, ver lib/services/customer-service.ts).
 * - Sem o gate de Member, qualquer usuário logado alcança esta superfície
 *   em qualquer tenant: rate limit por usuário+org, folgado para uso
 *   normal, contém abuso (cada chamada pode criar um Customer).
 */
export const customerActionClient = authActionClient.use(
  async ({ next, ctx }) => {
    // Trial vencido não tranca o cliente fora da própria conta: ler e
    // cancelar seguem liberados. O que cria ou move reserva usa
    // customerBookingActionClient, que recusa o trial vencido.
    const organization = await resolveCustomerFacingOrganization({ allowExpiredTrial: true });
    const { allowed } = await checkRateLimit(
      `customer-action:${ctx.user.id}:${organization.id}`,
      { windowSeconds: 60, max: 120 },
    );
    if (!allowed) {
      throw new ActionError(
        "Muitas tentativas. Aguarde um minuto e tente novamente.",
      );
    }
    return runWithTenant(organization.id, async () => {
      const customer = await findOrCreateCustomerForUser({
        id: ctx.user.id,
        name: ctx.user.name,
        email: ctx.user.email,
        emailVerified: ctx.user.emailVerified,
      });
      return next({ ctx: { organization, customer } });
    });
  },
);

/**
 * Cliente final em ações que CRIAM reserva (agendar, entrar na lista de
 * espera, reivindicar vaga): recusa quando o teste grátis do negócio venceu,
 * a mesma regra do wizard público (publicTenantActionClient) e da vitrine.
 * Ações que só leem ou cancelam continuam em customerActionClient: o cliente
 * sempre pode cancelar a própria reserva, mesmo num negócio vencido.
 */
export const customerBookingActionClient = customerActionClient.use(async ({ next, ctx }) => {
  if (isFreeTrialExpired(ctx.organization)) {
    throw new ActionError("Organização indisponível.");
  }
  // Stryker disable next-line ObjectLiteral: equivalente. O next-safe-action mescla o contexto que o cliente anterior já montou; este objeto repete o que já está lá.
  return next({ ctx });
});

/**
 * Cliente para actions da plataforma (SuperAdmin) — escopo cross-tenant
 * explícito via runWithPlatformScope. Mantém `user` no ctx (quem está
 * chamando, não só se pode) — sem consumidor até agora, mas qualquer action
 * que precise registrar autoria (ex.: markReferralConverted) depende disso.
 */
export const platformAdminActionClient = authActionClient.use(
  async ({ next, ctx }) => {
    if (ctx.user.role !== "superadmin") {
      throw new ActionError("Unauthorized");
    }
    // Stryker disable next-line ObjectLiteral: equivalente. O next-safe-action mescla o contexto que o cliente anterior já montou; este objeto repete o que já está lá.
    return runWithPlatformScope(() => next({ ctx: { user: ctx.user } }));
  },
);
