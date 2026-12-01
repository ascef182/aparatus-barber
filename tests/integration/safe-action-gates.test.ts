import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

/**
 * Executa a cadeia REAL de middlewares de autorização (lib/safe-action.ts):
 * sessão -> tenant do host -> membership -> permissão -> MFA -> teste grátis.
 * Só a sessão do Better Auth e o host da requisição são simulados; o resto
 * (banco com RLS, getMembership, hasPermission, regras de trial e de MFA)
 * roda de verdade. Antes disto, nenhum teste invocava estes clientes: os
 * testes de RBAC exercitavam apenas as funções que eles chamam.
 */

const state = vi.hoisted(() => ({
  host: "",
  session: null as null | { user: Record<string, unknown>; session: Record<string, unknown> },
  sessionArgs: undefined as undefined | { headers: Headers },
  rateAllowed: true,
  rateCalls: [] as Array<{ key: string; windowSeconds: number; max: number }>,
  captured: [] as unknown[],
  logged: [] as Array<{ level: string; fields: Record<string, unknown>; message: unknown }>,
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: state.host }),
}));
vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: async (args: { headers: Headers }) => {
        state.sessionArgs = args;
        return state.session;
      },
    },
  },
}));
// O limitador usa Redis (E/S externa); aqui só importa a decisão dele e a chave que a regra monta.
vi.mock("@/lib/rate-limit", () => ({
  getClientIp: async () => "203.0.113.7",
  checkRateLimit: async (key: string, options: { windowSeconds: number; max: number }) => {
    state.rateCalls.push({ key, ...options });
    return { allowed: state.rateAllowed, remaining: 0 };
  },
}));
vi.mock("@sentry/nextjs", () => ({ captureException: (error: unknown) => state.captured.push(error) }));
// O logger real continua rodando; só registramos o que a regra manda para ele.
vi.mock("@/lib/logger", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/logger")>();
  return {
    ...original,
    logger: (...args: Parameters<typeof original.logger>) => {
      const real = original.logger(...args);
      return new Proxy(real, {
        get: (target, prop) =>
          prop === "error"
            ? (fields: Record<string, unknown>, ...rest: unknown[]) => {
                state.logged.push({ level: "error", fields, message: rest[0] });
                return (target.error as (...a: unknown[]) => unknown)(fields, ...rest);
              }
            : Reflect.get(target, prop),
      });
    },
  };
});

import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { runWithPlatformScope } from "@/lib/tenant-context";
import { getRootDomain } from "@/lib/tenant-host";
import { requireTenantId } from "@/lib/tenant-context";
import {
  actionClient,
  ActionError,
  customerActionClient,
  customerBookingActionClient,
  platformAdminActionClient,
  publicTenantActionClient,
  staffActionClient,
  staffWriteActionClient,
  tenantActionClient,
} from "@/lib/safe-action";

const root = getRootDomain();
const day = 24 * 60 * 60 * 1000;
const uid = () => randomUUID().slice(0, 8);

const orgA = { id: randomUUID(), slug: `gate-a-${uid()}` };
const orgB = { id: randomUUID(), slug: `gate-b-${uid()}` };
const orgSuspended = { id: randomUUID(), slug: `gate-s-${uid()}` };
const orgTrialExpired = { id: randomUUID(), slug: `gate-t-${uid()}` };
const orgChurned = { id: randomUUID(), slug: `gate-c-${uid()}` };
const orgIds = [orgA.id, orgB.id, orgSuspended.id, orgTrialExpired.id, orgChurned.id];

const users = {
  owner: randomUUID(),
  professional: randomUUID(),
  manager: randomUUID(),
  customer: randomUUID(),
  outsider: randomUUID(),
};

const asUser = (id: string, extra: Record<string, unknown> = {}) => {
  state.session = {
    user: { id, name: "Fulano", email: `${id}@example.com`, emailVerified: true, role: "user", twoFactorEnabled: true, ...extra },
    session: { id: randomUUID() },
  };
};
const atHost = (slug: string) => {
  state.host = `${slug}.${root}`;
};

// Ações-sonda: devolvem o que o middleware colocou no contexto.
const probeTenant = tenantActionClient.action(async ({ ctx }) => ({ org: ctx.organization.id, role: ctx.membership.role }));
const probeCustomer = customerActionClient.action(async ({ ctx }) => ({ org: ctx.organization.id, customer: ctx.customer.id }));
const probeCustomerBooking = customerBookingActionClient.action(async ({ ctx }) => ({ customer: ctx.customer.id }));
const probeServiceManage = staffActionClient({ service: ["manage"] }).action(async ({ ctx }) => ({ role: ctx.membership.role }));
const probeBookingRead = staffActionClient({ booking: ["read"] }).action(async () => ({ ok: true }));
const probeSettingsWrite = staffWriteActionClient({ settings: ["manage"] }).action(async () => ({ ok: true }));

beforeAll(async () => {
  await prisma.organization.createMany({
    data: [
      { id: orgA.id, name: "Gate A", slug: orgA.slug },
      { id: orgB.id, name: "Gate B", slug: orgB.slug },
      { id: orgSuspended.id, name: "Gate S", slug: orgSuspended.slug, status: "SUSPENDED" },
      { id: orgTrialExpired.id, name: "Gate T", slug: orgTrialExpired.slug, createdAt: new Date(Date.now() - 30 * day) },
      { id: orgChurned.id, name: "Gate C", slug: orgChurned.slug, status: "CHURNED" },
    ],
  });
  await prisma.user.createMany({
    data: Object.entries(users).map(([name, id]) => ({ id, name, email: `${id}@example.com` })),
  });
  await prisma.member.createMany({
    data: [
      { id: randomUUID(), organizationId: orgA.id, userId: users.owner, role: "owner" },
      { id: randomUUID(), organizationId: orgA.id, userId: users.professional, role: "professional" },
      { id: randomUUID(), organizationId: orgA.id, userId: users.manager, role: "manager" },
      { id: randomUUID(), organizationId: orgSuspended.id, userId: users.owner, role: "owner" },
      { id: randomUUID(), organizationId: orgTrialExpired.id, userId: users.owner, role: "owner" },
      { id: randomUUID(), organizationId: orgChurned.id, userId: users.owner, role: "owner" },
    ],
  });
});

afterAll(async () => {
  await runWithPlatformScope(async () => {
    await db.customer.deleteMany({ where: { organizationId: { in: orgIds } } });
  });
  await prisma.member.deleteMany({ where: { organizationId: { in: orgIds } } });
  await prisma.user.deleteMany({ where: { id: { in: Object.values(users) } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.$disconnect();
});

beforeEach(() => {
  state.session = null;
  state.host = "";
  state.sessionArgs = undefined;
  state.rateAllowed = true;
  state.rateCalls.length = 0;
  state.captured.length = 0;
  state.logged.length = 0;
});

describe("sessão e tenant", () => {
  test("sem sessão nenhuma action autenticada executa", async () => {
    atHost(orgA.slug);
    const result = await probeTenant();
    expect(result.data).toBeUndefined();
    expect(result.serverError).toBe("Unauthorized");
  });

  test("em um host que não é de tenant (domínio raiz) a action é recusada", async () => {
    asUser(users.owner);
    state.host = root;
    expect((await probeTenant()).serverError).toBe("Tenant não identificado.");
  });

  test("membro da organização A, com a sessão apontando para o host da B, é recusado (cross-tenant)", async () => {
    asUser(users.owner);
    atHost(orgB.slug);
    expect((await probeTenant()).serverError).toBe("Sem acesso a esta organização.");
  });

  test("o mesmo usuário no host certo entra e recebe o papel real do banco", async () => {
    asUser(users.owner);
    atHost(orgA.slug);
    expect((await probeTenant()).data).toEqual({ org: orgA.id, role: "owner" });
  });

  test("organização suspensa recusa até o próprio dono", async () => {
    asUser(users.owner);
    atHost(orgSuspended.slug);
    expect((await probeTenant()).serverError).toBe("Organização indisponível.");
  });
});

describe("a sessão é lida da requisição, e organização encerrada é recusada", () => {
  test("getSession recebe os cabeçalhos da requisição atual (é daí que sai o cookie)", async () => {
    asUser(users.owner);
    atHost(orgA.slug);
    await probeTenant();
    expect(state.sessionArgs?.headers.get("host")).toBe(`${orgA.slug}.${root}`);
  });

  test("organização encerrada (CHURNED) é recusada, como a suspensa", async () => {
    asUser(users.owner);
    atHost(orgChurned.slug);
    expect((await probeTenant()).serverError).toBe("Organização indisponível.");
    expect((await probeCustomer()).serverError).toBe("Organização indisponível.");
  });

  test("organização que não existe é recusada com a mesma mensagem (não confirma o que existe)", async () => {
    asUser(users.owner);
    atHost(`nao-existe-${uid()}`);
    expect((await probeTenant()).serverError).toBe("Organização indisponível.");
  });
});

describe("permissão por papel (staffActionClient)", () => {
  test("professional não executa service:manage, owner e manager executam", async () => {
    atHost(orgA.slug);
    asUser(users.professional);
    expect((await probeServiceManage()).serverError).toBe("Sem permissão para esta ação.");
    asUser(users.owner);
    expect((await probeServiceManage()).data).toEqual({ role: "owner" });
    asUser(users.manager);
    expect((await probeServiceManage()).data).toEqual({ role: "manager" });
  });

  test("usuário sem vínculo com a equipe não passa nem em leitura", async () => {
    atHost(orgA.slug);
    asUser(users.outsider);
    expect((await probeBookingRead()).serverError).toBe("Sem acesso a esta organização.");
  });
});

describe("MFA do dono (trava dentro da action, não só na página)", () => {
  test("dono sem 2FA dentro do prazo de graça passa; vencido o prazo, é bloqueado", async () => {
    atHost(orgA.slug);
    asUser(users.owner, { twoFactorEnabled: false });

    await prisma.member.updateMany({ where: { organizationId: orgA.id, userId: users.owner }, data: { mfaGracePeriodEndsAt: new Date(Date.now() + day) } });
    expect((await probeBookingRead()).data).toEqual({ ok: true });

    await prisma.member.updateMany({ where: { organizationId: orgA.id, userId: users.owner }, data: { mfaGracePeriodEndsAt: new Date(Date.now() - day) } });
    expect((await probeBookingRead()).serverError).toMatch(/autenticação em duas etapas/);

    asUser(users.owner, { twoFactorEnabled: true });
    expect((await probeBookingRead()).data).toEqual({ ok: true });
  });
});

describe("MFA: quem precisa, o prazo e o limite exato", () => {
  const setGrace = (userId: string, value: Date | null) =>
    prisma.member.updateMany({ where: { organizationId: orgA.id, userId }, data: { mfaGracePeriodEndsAt: value } });

  test("gerente comum NÃO precisa de 2FA: passa mesmo com o prazo vencido", async () => {
    atHost(orgA.slug);
    asUser(users.manager, { twoFactorEnabled: false });
    await setGrace(users.manager, new Date(Date.now() - day));
    expect((await probeBookingRead()).data).toEqual({ ok: true });
  });

  test("superadmin da plataforma precisa de 2FA mesmo sem ser dono do negócio", async () => {
    atHost(orgA.slug);
    asUser(users.manager, { role: "superadmin", twoFactorEnabled: false });
    await setGrace(users.manager, new Date(Date.now() - day));
    expect((await probeBookingRead()).serverError).toMatch(/autenticação em duas etapas/);
    asUser(users.manager, { role: "superadmin", twoFactorEnabled: true });
    expect((await probeBookingRead()).data).toEqual({ ok: true });
  });

  test("a fronteira do prazo: no instante exato ainda passa, 1 ms depois bloqueia", async () => {
    atHost(orgA.slug);
    asUser(users.owner, { twoFactorEnabled: false });
    const deadline = new Date("2026-12-10T12:00:00.000Z");
    await setGrace(users.owner, deadline);
    vi.useFakeTimers({ toFake: ["Date"] }); // só o relógio: timers reais mantêm o banco funcionando
    try {
      vi.setSystemTime(deadline);
      expect((await probeBookingRead()).data).toEqual({ ok: true });
      vi.setSystemTime(new Date(deadline.getTime() + 1));
      expect((await probeBookingRead()).serverError).toMatch(/autenticação em duas etapas/);
    } finally {
      vi.useRealTimers();
    }
  });

  test("dono sem prazo gravado recebe agora um prazo de 7 dias (e fica gravado)", async () => {
    atHost(orgA.slug);
    asUser(users.owner, { twoFactorEnabled: false });
    await setGrace(users.owner, null);
    const now = new Date("2026-12-10T12:00:00.000Z");
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(now);
      expect((await probeBookingRead()).data).toEqual({ ok: true });
    } finally {
      vi.useRealTimers();
    }
    const saved = await prisma.member.findFirstOrThrow({ where: { organizationId: orgA.id, userId: users.owner } });
    expect(saved.mfaGracePeriodEndsAt?.toISOString()).toBe(new Date(now.getTime() + 7 * day).toISOString());
    await setGrace(users.owner, null);
  });
});

describe("teste grátis vencido (staffWriteActionClient)", () => {
  test("negócio ativo escreve normalmente (o bloqueio é só do vencido)", async () => {
    atHost(orgA.slug);
    asUser(users.owner);
    expect((await probeSettingsWrite()).data).toEqual({ ok: true });
  });

  test("escrita é bloqueada, leitura continua liberada", async () => {
    atHost(orgTrialExpired.slug);
    asUser(users.owner);
    expect((await probeSettingsWrite()).serverError).toMatch(/período de teste gratuito/);
    expect((await probeBookingRead()).data).toEqual({ ok: true });
  });
});

describe("cliente final (customerActionClient): usuário que NÃO é da equipe", () => {
  test("um cliente comum consegue usar a área de conta: recebe o próprio Customer, do tenant do host", async () => {
    asUser(users.customer);
    atHost(orgA.slug);
    const result = await probeCustomer();
    expect(result.serverError).toBeUndefined();
    expect(result.data?.org).toBe(orgA.id);

    const customer = await runWithPlatformScope(() => db.customer.findFirstOrThrow({ where: { id: result.data!.customer } }));
    expect(customer.userId).toBe(users.customer);
    expect(customer.organizationId).toBe(orgA.id);
  });

  test("o mesmo cliente em outro tenant recebe outro Customer (nunca o do primeiro)", async () => {
    asUser(users.customer);
    atHost(orgA.slug);
    const inA = (await probeCustomer()).data!.customer;
    atHost(orgB.slug);
    const inB = (await probeCustomer()).data!.customer;
    expect(inB).not.toBe(inA);
    expect((await runWithPlatformScope(() => db.customer.findFirstOrThrow({ where: { id: inB } }))).organizationId).toBe(orgB.id);
  });

  test("negócio com teste grátis vencido: o cliente não cria reserva, mas continua podendo ler e cancelar", async () => {
    asUser(users.customer);
    atHost(orgTrialExpired.slug);
    expect((await probeCustomerBooking()).serverError).toBe("Organização indisponível.");
    expect((await probeCustomer()).data?.org).toBe(orgTrialExpired.id); // ler/cancelar segue liberado
    atHost(orgA.slug);
    expect((await probeCustomerBooking()).data?.customer).toBeTruthy(); // negócio ativo: cria normalmente
  });

  test("a sessão de cliente não vale como permissão de equipe", async () => {
    asUser(users.customer);
    atHost(orgA.slug);
    expect((await probeServiceManage()).serverError).toBe("Sem acesso a esta organização.");
  });
});

describe("cliente público do wizard de reserva (publicTenantActionClient)", () => {
  const probePublic = publicTenantActionClient.action(async ({ ctx }) => ({ org: ctx.organization.id, scope: requireTenantId() }));

  test("sem login, em um negócio ativo, funciona e roda no escopo do tenant do host", async () => {
    atHost(orgA.slug);
    expect((await probePublic()).data).toEqual({ org: orgA.id, scope: orgA.id });
  });

  test("não aceita host que não é de tenant", async () => {
    state.host = root;
    expect((await probePublic()).serverError).toBe("Tenant não identificado.");
  });

  test.each([
    ["suspenso", () => orgSuspended.slug],
    ["encerrado", () => orgChurned.slug],
    ["com teste grátis vencido", () => orgTrialExpired.slug],
    ["inexistente", () => `nao-existe-${uid()}`],
  ])("recusa negócio %s com a mesma mensagem", async (_name, slug) => {
    atHost(slug());
    expect((await probePublic()).serverError).toBe("Organização indisponível.");
    expect(state.rateCalls, "recusa antes de gastar o limite de tentativas").toEqual([]);
  });

  test("o limite é de 20 tentativas por minuto, por IP e por negócio", async () => {
    atHost(orgA.slug);
    await probePublic();
    expect(state.rateCalls).toEqual([{ key: `public-tenant-action:203.0.113.7:${orgA.id}`, windowSeconds: 60, max: 20 }]);
  });

  test("quando o limite estoura, a ação não executa e a mensagem pede para aguardar", async () => {
    atHost(orgA.slug);
    state.rateAllowed = false;
    let executed = false;
    const guarded = publicTenantActionClient.action(async () => {
      executed = true;
      return { ok: true };
    });
    expect((await guarded()).serverError).toBe("Muitas tentativas. Aguarde um minuto e tente novamente.");
    expect(executed).toBe(false);
  });
});

describe("cliente do superadmin da plataforma (platformAdminActionClient)", () => {
  const probePlatform = platformAdminActionClient.action(async ({ ctx }) => ({
    user: ctx.user.id,
    // Só no escopo de plataforma o `db` enxerga clientes de TODOS os negócios.
    customersAcrossTenants: await db.customer.count({ where: { organizationId: { in: [orgA.id, orgB.id] } } }),
  }));

  test("usuário comum e papel parecido com superadmin são recusados", async () => {
    atHost(orgA.slug);
    for (const role of ["user", "admin", "owner", "Superadmin", undefined]) {
      asUser(users.owner, { role });
      expect((await probePlatform()).serverError, String(role)).toBe("Unauthorized");
    }
  });

  test("sem sessão é recusado", async () => {
    expect((await probePlatform()).serverError).toBe("Unauthorized");
  });

  test("superadmin passa, e a ação roda em escopo de plataforma (enxerga dois negócios de uma vez)", async () => {
    await runWithPlatformScope(async () => {
      await db.customer.create({ data: { organizationId: orgA.id, name: "Cliente A" } });
      await db.customer.create({ data: { organizationId: orgB.id, name: "Cliente B" } });
    });
    asUser(users.outsider, { role: "superadmin" });
    const result = await probePlatform();
    expect(result.data?.user).toBe(users.outsider);
    expect(result.data?.customersAcrossTenants).toBeGreaterThanOrEqual(2);
  });
});

describe("tratamento de erro das actions", () => {
  test("erro de negócio (ActionError) mostra a própria mensagem ao usuário", async () => {
    const action = actionClient.action(async () => {
      throw new ActionError("Horário indisponível.");
    });
    expect((await action()).serverError).toBe("Horário indisponível.");
    expect(state.captured).toEqual([]); // não é bug: não vai para o Sentry
  });

  test("erro inesperado NUNCA vaza a mensagem interna: devolve texto genérico e vai para o Sentry", async () => {
    const action = actionClient.action(async () => {
      throw new Error("falha interna: senha=hunter2 em db.exemplo.com");
    });
    const result = await action();
    expect(result.serverError).toBe("Erro interno. Tente novamente.");
    expect(JSON.stringify(result)).not.toContain("hunter2");
    expect(state.captured).toHaveLength(1);
    expect(state.captured[0]).toBeInstanceOf(Error);
  });

  test("o erro que vai para o log e para o Sentry é o SANITIZADO: sem e-mail, telefone nem campo sensível", async () => {
    const action = actionClient.action(async () => {
      throw new Error("violação de unicidade para joao.silva@exemplo.com.br, telefone +5511936205799, password=hunter2");
    });
    await action();
    const sent = [String((state.captured[0] as Error).message), String((state.logged[0]!.fields.err as Error).message)];
    for (const message of sent) {
      expect(message).toContain("[EMAIL_REDACTED]");
      expect(message).not.toContain("joao.silva@exemplo.com.br");
      expect(message).not.toContain("5511936205799");
      expect(message).not.toContain("hunter2");
    }
    expect(state.logged[0]!.fields.err).toBe(state.captured[0]); // a mesma versão nos dois destinos
    expect(state.logged[0]!.message).toBe("Unexpected server action error");
  });

  test("valor lançado que não é Error também vira o texto genérico", async () => {
    const action = actionClient.action(async () => {
      throw "texto solto";
    });
    expect((await action()).serverError).toBe("Erro interno. Tente novamente.");
    expect(state.captured).toHaveLength(1);
  });
});
