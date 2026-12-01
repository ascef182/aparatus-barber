import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { auth } from "@/lib/auth";
import { resolveTenantSlug } from "@/lib/tenant-host";
import { getOrganizationBySlug } from "@/lib/services/organization-service";
import { runWithTenant } from "@/lib/tenant-context";
import { findOrCreateCustomerForUser } from "@/lib/services/customer-service";
import { ProfileForm } from "./profile-form";
import { PrivacyRights } from "./privacy-rights";
import { PageContainer, PageHeader } from "@/app/_components/ui/page";

export default async function AccountProfilePage() {
  const requestHeaders = await headers();
  const session = await auth.api.getSession({ headers: requestHeaders });
  const slug = resolveTenantSlug(requestHeaders.get("host"));
  if (!session?.user || !slug) redirect("/");
  const organization = await getOrganizationBySlug(slug);
  if (!organization) redirect("/");

  const customer = await runWithTenant(organization.id, () =>
    findOrCreateCustomerForUser({
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
      emailVerified: session.user.emailVerified,
    }),
  );

  const t = await getTranslations("account.profile");

  return (
    <PageContainer>
      <PageHeader title={t("title")} />
      <div className="max-w-md">
        <ProfileForm
          initialName={customer.name}
          initialEmail={customer.email}
          initialPhone={customer.phone}
          initialMarketingConsent={customer.marketingConsentAt !== null}
        />
        <PrivacyRights />
      </div>
    </PageContainer>
  );
}
