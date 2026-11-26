-- Sem ALTER TABLE ... ENABLE ROW LEVEL SECURITY de propósito: "referral" liga
-- duas Organizations diferentes (referrer + referred), então não é um model
-- tenant-scoped (não está em TENANT_MODELS, lib/db.ts) -- mesmo padrão de
-- "deviceFingerprint". Acessar só via runWithPlatformScope ou prisma cru.

-- AlterTable
ALTER TABLE "organization" ADD COLUMN     "referralCode" TEXT;

-- CreateTable
CREATE TABLE "referral" (
    "id" TEXT NOT NULL,
    "referrerOrganizationId" TEXT NOT NULL,
    "referredOrganizationId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "convertedAt" TIMESTAMPTZ,
    "convertedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "referral_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "referral_referredOrganizationId_key" ON "referral"("referredOrganizationId");

-- CreateIndex
CREATE INDEX "referral_referrerOrganizationId_idx" ON "referral"("referrerOrganizationId");

-- CreateIndex
CREATE UNIQUE INDEX "organization_referralCode_key" ON "organization"("referralCode");

-- AddForeignKey
ALTER TABLE "referral" ADD CONSTRAINT "referral_referrerOrganizationId_fkey" FOREIGN KEY ("referrerOrganizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referral" ADD CONSTRAINT "referral_referredOrganizationId_fkey" FOREIGN KEY ("referredOrganizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

