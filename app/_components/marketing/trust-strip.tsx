import { getTranslations } from "next-intl/server";
import { Reveal } from "./reveal";

/** Faixa de confiança da referência, só com fatos verificáveis do produto
 *  (0% de comissão: PRODUCT.md; LGPD e Stripe: o que o código implementa).
 *  Nenhum número de "clientes", "avaliações" ou "conversão" é inventado. */
export async function TrustStrip() {
  const t = await getTranslations("landing.trust");
  const items = [
    { badge: t("commissionBadge"), text: t("commissionText") },
    { badge: t("lgpdBadge"), text: t("lgpdText") },
    { badge: t("stripeBadge"), text: t("stripeText") },
  ];

  return (
    <Reveal className="mx-auto grid max-w-7xl gap-6 px-4 py-10 sm:px-8 lg:grid-cols-[1.1fr_2fr] lg:items-center">
      <p className="max-w-sm text-[15px] leading-relaxed text-[var(--fy-body)]">{t("lead")}</p>
      <ul className="grid gap-4 sm:grid-cols-3">
        {items.map((item, i) => (
          <li key={item.badge} className={i > 0 ? "sm:border-l sm:border-[var(--border)] sm:pl-4" : ""}>
            <span className="fy-primary inline-block rounded-md px-2 py-1 text-[12px] font-semibold">{item.badge}</span>
            <p className="mt-2 text-[14px] leading-snug text-[var(--fy-body)]">{item.text}</p>
          </li>
        ))}
      </ul>
    </Reveal>
  );
}
