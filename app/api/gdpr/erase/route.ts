import { randomUUID } from "node:crypto";
import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { eraseCustomersForUser } from "@/lib/services/customer-service";
import { countMembershipsForUser, deleteUserAccount } from "@/lib/services/member-service";
import { checkRateLimit } from "@/lib/rate-limit";
import { logger, runWithRequestContext } from "@/lib/logger";
import { logAuditEvent } from "@/lib/services/audit-service";
import { badRequest, forbidden, tooManyRequests, unauthorized } from "@/lib/http-errors";
import { isSameSiteOrigin } from "@/lib/http-origin";

/**
 * Direito à eliminação (LGPD, Art. 18, VI; antes chamado GDPR Art. 17). Anonimiza Customer em todos os
 * tenants do usuário; Booking/pagamento são preservados (retenção fiscal).
 * Deleta o User global só se não houver mais Member ativo em nenhum tenant
 * (dono de barbearia não pode se autoerasar e deletar o próprio negócio).
 *
 * IRREVERSÍVEL, então exige duas provas além do cookie de sessão: `Origin` do
 * mesmo site (defesa de CSRF, ver lib/http-origin.ts) e `{ "confirm": true }`
 * no corpo (um clique acidental ou uma requisição forjada não apagam a conta).
 *
 * runWithRequestContext: ver mesmo comentário em app/api/gdpr/export/route.ts.
 */
export async function POST(request: Request) {
  return runWithRequestContext({ requestId: randomUUID() }, async () => {
    const session = await auth.api.getSession({ headers: await headers() });
    if (!session?.user) return unauthorized("Unauthorized");
    if (!isSameSiteOrigin(request.headers.get("origin"))) return forbidden("Origem não permitida.");
    const body = (await request.json().catch(() => null)) as { confirm?: unknown } | null;
    if (body?.confirm !== true) return badRequest("Confirmação obrigatória.");

    const { allowed } = await checkRateLimit(`gdpr-erase:${session.user.id}`, { windowSeconds: 86400, max: 3 });
    if (!allowed) return tooManyRequests("Muitas solicitações. Tente novamente em 24h.");

    const { organizationIds } = await eraseCustomersForUser(session.user.id);
    for (const organizationId of organizationIds) {
      await logAuditEvent({ actorId: session.user.id, entity: "Customer", action: "CUSTOMER_ERASED", organizationId });
    }

    const activeMemberships = await countMembershipsForUser(session.user.id);
    if (activeMemberships === 0) {
      await deleteUserAccount(session.user.id);
    }

    logger({ userId: session.user.id }).info({ organizationIds }, "gdpr.erased");
    return NextResponse.json({ erased: true, organizationsAffected: organizationIds.length });
  });
}
