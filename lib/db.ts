import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import {
  getTenantContext,
  MissingTenantContextError,
  type TenantContext,
} from "@/lib/tenant-context";
import { scopeArgs, TENANT_MODELS } from "@/lib/tenant-scope";

/**
 * Client Prisma com escopo de tenant fail-closed, em duas camadas
 * independentes (plano de RLS, seções 2 e 4):
 * - Camada 1 (aplicação): model tenant-scoped + sem contexto -> lança
 *   MissingTenantContextError; contexto "tenant" -> injeta organizationId
 *   em where/data; contexto "platform" -> bypass explícito (SuperAdmin/jobs).
 * - Camada 2 (Postgres): cada operação tenant-scoped roda dentro de
 *   `prisma.$transaction([setConfig, query])` — um batch que garante que o
 *   `set_config` e a query real compartilham a mesma conexão, para que as
 *   políticas de RLS (que leem app.tenant_id/app.bypass_rls via
 *   current_setting) vejam o valor certo. Isso vale mesmo rodando como a
 *   role owner (RLS não é FORCE ainda — ver seção 4.5 do plano); quando a
 *   app passar a conectar como `app_runtime`, essa camada passa a valer
 *   de verdade, sem precisar mudar este arquivo de novo.
 *
 * Limite conhecido: $queryRaw/$executeRaw fora deste arquivo não passam
 * por nenhuma das duas camadas — proibidos fora da camada de serviço por
 * ESLint e revisão.
 */
export const db = prisma.$extends({
  // Stryker disable next-line StringLiteral: equivalente. É só o rótulo da extensão, sem efeito no comportamento.
  name: "tenant-scope",
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        if (!TENANT_MODELS.has(model)) {
          return query(args);
        }

        const ctx = getTenantContext();
        if (!ctx) {
          throw new MissingTenantContextError(`${model}.${operation}`);
        }

        if (ctx.kind === "platform") {
          const setBypass = prisma.$executeRaw`SELECT set_config('app.bypass_rls', 'on', true)`;
          const [, result] = await prisma.$transaction([
            setBypass,
            query(args),
          ]);
          return result;
        }

        const a = scopeArgs(
          model,
          operation,
          args,
          ctx.organizationId,
        ) as typeof args;
        const setTenant = prisma.$executeRaw`SELECT set_config('app.tenant_id', ${ctx.organizationId}, true), set_config('app.bypass_rls', 'off', true)`;
        const [, result] = await prisma.$transaction([setTenant, query(a)]);
        return result;
      },
    },
  },
});

export type ScopedDb = typeof db;

/**
 * Escrita atômica multi-modelo com escopo de tenant. Sem chamadas
 * existentes hoje — API preparatória para o dia em que um fluxo precisar
 * de várias operações em `TENANT_MODELS` na mesma transação Postgres
 * (ex.: criar Booking e decrementar redemptions de um Coupon juntos).
 *
 * Não usa `prisma.$extends()` porque o client de transação interativa do
 * Prisma (`tx`) não expõe `$extends` — em vez disso, envolve `tx` num
 * Proxy que aplica a mesma injeção de where/data de `scopeArgs` para
 * models em TENANT_MODELS, sem abrir uma segunda transação (já estamos
 * dentro de uma).
 */
export async function runInTenantTransaction<T>(
  fn: (tx: ScopedDb) => Promise<T>,
): Promise<T> {
  const ctx = getTenantContext();
  if (!ctx) {
    throw new MissingTenantContextError("runInTenantTransaction");
  }

  return prisma.$transaction(async (tx) => {
    if (ctx.kind === "tenant") {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${ctx.organizationId}, true), set_config('app.bypass_rls', 'off', true)`;
    } else {
      await tx.$executeRaw`SELECT set_config('app.bypass_rls', 'on', true)`;
    }

    const scopedTx = buildScopedTransactionClient(tx, ctx);
    return fn(scopedTx);
  });
}

function buildScopedTransactionClient(
  tx: Prisma.TransactionClient,
  ctx: TenantContext,
): ScopedDb {
  return new Proxy(tx, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (
        typeof prop !== "string" ||
        typeof value !== "object" ||
        value === null
      ) {
        return value;
      }
      const model = prop.charAt(0).toUpperCase() + prop.slice(1);
      if (!TENANT_MODELS.has(model) || ctx.kind !== "tenant") {
        return value;
      }
      const organizationId = ctx.organizationId;
      return new Proxy(value, {
        get(delegateTarget, operation, delegateReceiver) {
          const fn = Reflect.get(delegateTarget, operation, delegateReceiver);
          if (typeof operation !== "string" || typeof fn !== "function") {
            return fn;
          }
          return (args: unknown) =>
            fn.call(
              delegateTarget,
              scopeArgs(model, operation, args, organizationId),
            );
        },
      });
    },
  }) as unknown as ScopedDb;
}
