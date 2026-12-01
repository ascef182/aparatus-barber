import { CrossTenantWriteError } from "@/lib/tenant-context";

/**
 * Regras PURAS do escopo por tenant (sem Prisma e sem banco): quais models são
 * de tenant, e como cada operação do Prisma é reescrita para só enxergar e só
 * escrever dados do próprio tenant. Fica separado de lib/db.ts para ser
 * testado diretamente: no banco, a RLS do Postgres é um segundo muro que
 * esconderia a falta desta camada, então só um teste direto prova que ela
 * existe (tests/unit/tenant-scope.test.ts).
 */

/**
 * Models cuja tabela tem coluna organizationId e DEVEM ser escopados por
 * tenant. Todo model novo com organizationId entra aqui E na suite de
 * isolamento (tests/tenant-isolation.test.ts) — regra de PR.
 * Member/Invitation ficam de fora: são gerenciados pelo plugin organization
 * do Better Auth, que opera pelo client cru (lib/prisma). Os mesmos 15
 * nomes (em camelCase via @@map) recebem política de RLS no Postgres —
 * ver prisma/migrations/20260720120000_add_rls_policies.
 */
export const TENANT_MODELS: ReadonlySet<string> = new Set([
  "Location",
  "Staff",
  "StaffWorkingHours",
  "StaffAbsence",
  "ClosedPeriod",
  "Service",
  "ServiceImage",
  "StaffService",
  "Customer",
  "Coupon",
  "CouponService",
  "Booking",
  "BookingAttachment",
  "TenantSettings",
  "AuditLog",
  "TenantImpressum",
  "QuoteRequest",
  "Conversation",
  "Message",
  "CustomerCoupon",
  "NotificationLog",
  "WaitlistEntry",
]);

// Operações cujo `where` aceita filtro composto (lista não-única).
export const WHERE_OPS: ReadonlySet<string> = new Set([
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
  "updateMany",
  "updateManyAndReturn",
  "deleteMany",
]);

// Operações com `where` único — Prisma aceita campos extras não-únicos
// junto do campo único (extended where unique).
export const UNIQUE_WHERE_OPS: ReadonlySet<string> = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "update",
  "delete",
  "upsert",
]);

type AnyArgs = {
  where?: Record<string, unknown>;
  data?: Record<string, unknown> | Record<string, unknown>[];
  create?: Record<string, unknown>;
  update?: Record<string, unknown>;
};

export function assertNoForeignOrgId(
  value: Record<string, unknown> | undefined,
  organizationId: string,
  detail: string,
) {
  if (
    value &&
    "organizationId" in value &&
    value.organizationId !== organizationId
  ) {
    throw new CrossTenantWriteError(detail);
  }
}

/**
 * Injeta/valida organizationId em where/data conforme o tipo de operação.
 * Compartilhada entre o client `db` (seção principal) e
 * `runInTenantTransaction` (escritas atômicas multi-modelo).
 */
export function scopeArgs(
  model: string,
  operation: string,
  args: unknown,
  organizationId: string,
): unknown {
  const a = (args ?? {}) as AnyArgs;
  const detail = `${model}.${operation}`;

  if (WHERE_OPS.has(operation)) {
    a.where = { AND: [a.where ?? {}, { organizationId }] };
  } else if (UNIQUE_WHERE_OPS.has(operation)) {
    a.where = { ...a.where, organizationId };
    if (operation === "upsert") {
      assertNoForeignOrgId(a.create, organizationId, detail);
      // O `update` do upsert também pode tentar mover um registro existente para outro tenant.
      assertNoForeignOrgId(a.update, organizationId, detail);
      a.create = { ...a.create, organizationId };
    }
  } else if (operation === "create") {
    const data = a.data as Record<string, unknown> | undefined;
    assertNoForeignOrgId(data, organizationId, detail);
    a.data = { ...data, organizationId };
  } else if (
    operation === "createMany" ||
    operation === "createManyAndReturn"
  ) {
    const rows = Array.isArray(a.data) ? a.data : a.data ? [a.data] : [];
    for (const row of rows) {
      assertNoForeignOrgId(row, organizationId, detail);
    }
    a.data = rows.map((row) => ({ ...row, organizationId }));
  }

  // Escritas não podem mover registros de tenant. A checagem vale para QUALQUER operação com `data`
  // (update, updateMany, updateManyAndReturn e também uma operação nova do Prisma que ainda não esteja
  // nas listas acima): na dúvida, bloqueia. Para lista de linhas (createMany) cada linha já foi checada.
  assertNoForeignOrgId(a.data as Record<string, unknown> | undefined, organizationId, detail);

  return a;
}
