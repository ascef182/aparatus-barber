import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { auth } from "@/lib/auth";
import { resolveTenantSlug } from "@/lib/tenant-host";
import { getOrganizationBySlug } from "@/lib/services/organization-service";
import { runWithTenant } from "@/lib/tenant-context";
import { findOrCreateCustomerForUser } from "@/lib/services/customer-service";
import { listWaitlistForCustomer } from "@/lib/services/waitlist-service";
import { WaitlistList } from "./waitlist-list";
import { PageContainer, PageHeader } from "@/app/_components/ui/page";

export default async function AccountWaitlistPage() {
  const requestHeaders = await headers();
  const session = await auth.api.getSession({ headers: requestHeaders });
  const slug = resolveTenantSlug(requestHeaders.get("host"));
  if (!session?.user || !slug) redirect("/");
  const organization = await getOrganizationBySlug(slug);
  if (!organization) redirect("/");

  const entries = await runWithTenant(organization.id, async () => {
    const customer = await findOrCreateCustomerForUser({
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
      emailVerified: session.user.emailVerified,
    });
    return listWaitlistForCustomer(customer.id);
  });

  const t = await getTranslations("account.waitlist");

  return (
    <PageContainer>
      <PageHeader title={t("title")} />
      <div>
        <WaitlistList
          entries={entries.map((entry) => ({
            id: entry.id,
            serviceName: entry.service.name,
            status: entry.status,
            notifyExpiresAt: entry.notifyExpiresAt?.toISOString() ?? null,
          }))}
          locale={organization.defaultLocale}
          timezone={organization.timezone}
        />
      </div>
    </PageContainer>
  );
}
