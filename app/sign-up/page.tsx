import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { auth } from "@/lib/auth";
import { listOrganizationsForUser } from "@/lib/services/member-service";
import { getTenantUrl } from "@/lib/tenant-host";
import { AuthSplitLayout } from "@/app/_components/auth-split-layout";
import { SignUpForm } from "./sign-up-form";

/**
 * Entrada do funil grátis: cadastro (e-mail+senha ou Google) sem depender
 * de Checkout Stripe. Quem já tem conta cai direto no onboarding (sem
 * organização) ou no próprio dashboard (já tem organização).
 */
const PLAN_SLUGS = ["starter", "growth", "pro"] as const;
// Mesmo charset de generateReferralCode (lib/services/referral-service.ts) —
// sanitiza antes de reinjetar em qualquer URL de redirect desta cadeia.
const REFERRAL_CODE_PATTERN = /^[A-Z0-9]{1,20}$/i;

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string; ref?: string }>;
}) {
  const session = await auth.api.getSession({ headers: await headers() });
  const t = await getTranslations("signUp");
  const { plan: rawPlan, ref: rawRef } = await searchParams;
  const plan = PLAN_SLUGS.find((slug) => slug === rawPlan?.toLowerCase());
  const referralCode = rawRef && REFERRAL_CODE_PATTERN.test(rawRef) ? rawRef : undefined;

  const onboardingParams = new URLSearchParams();
  if (plan) onboardingParams.set("plan", plan);
  if (referralCode) onboardingParams.set("ref", referralCode);
  const onboardingQuery = onboardingParams.size ? `?${onboardingParams}` : "";

  if (session?.user) {
    const memberships = await listOrganizationsForUser(session.user.id);
    if (memberships.length > 0) {
      redirect(getTenantUrl(memberships[0]!.organization.slug, "/dashboard"));
    }
    redirect(`/onboarding${onboardingQuery}`);
  }

  return (
    <AuthSplitLayout quote={t("quote")} quoteAuthor={t("quoteAuthor")}>
      <SignUpForm plan={plan} referralCode={referralCode} />
    </AuthSplitLayout>
  );
}
