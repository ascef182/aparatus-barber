import { listAllReferrals } from "@/lib/services/referral-service";
import { requireSuperadmin } from "../_lib/require-superadmin";
import { MarkConvertedButton } from "./mark-converted-button";

// Ferramenta interna pro pedido informal de indicação (idea #79,
// docs/marketing/plan.md §7, Move 1) — só isto: lista + marcar convertido à
// mão. Sem dashboard de tracking/comissão por tenant: isso é o programa
// formal (idea #137, Q3+), fora de escopo até existir base retida.
const dateFormat = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Sao_Paulo",
});

export default async function SuperadminReferralsPage() {
  await requireSuperadmin();
  const referrals = await listAllReferrals();

  return (
    <section>
      <h2 className="mb-3 font-semibold">Indicações ({referrals.length})</h2>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted text-left">
            <tr>
              <th className="p-2">Indicou</th>
              <th className="p-2">Indicado</th>
              <th className="p-2">Código</th>
              <th className="p-2">Data</th>
              <th className="p-2">Convertido em</th>
              <th className="p-2"></th>
            </tr>
          </thead>
          <tbody>
            {referrals.map((referral) => (
              <tr key={referral.id} className="border-t">
                <td className="p-2">{referral.referrerOrganization.name}</td>
                <td className="p-2">{referral.referredOrganization.name}</td>
                <td className="p-2 font-mono">{referral.code}</td>
                <td className="p-2">{dateFormat.format(referral.createdAt)}</td>
                <td className="p-2">
                  {referral.convertedAt ? dateFormat.format(referral.convertedAt) : "—"}
                </td>
                <td className="p-2">
                  {!referral.convertedAt && <MarkConvertedButton referralId={referral.id} />}
                </td>
              </tr>
            ))}
            {referrals.length === 0 && (
              <tr>
                <td className="p-2 text-muted-foreground" colSpan={6}>
                  Nenhuma indicação registrada ainda.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
