-- CreateEnum
CREATE TYPE "WaitlistStatus" AS ENUM ('ACTIVE', 'NOTIFIED', 'CLAIMED', 'EXPIRED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "BookingSource" ADD VALUE 'WAITLIST';

-- CreateTable
CREATE TABLE "waitlistEntry" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "staffId" TEXT,
    "customerId" TEXT NOT NULL,
    "desiredFrom" TIMESTAMPTZ NOT NULL,
    "desiredUntil" TIMESTAMPTZ NOT NULL,
    "status" "WaitlistStatus" NOT NULL DEFAULT 'ACTIVE',
    "notifiedAt" TIMESTAMPTZ,
    "notifyExpiresAt" TIMESTAMPTZ,
    "offeredStaffId" TEXT,
    "offeredStartAt" TIMESTAMPTZ,
    "claimedBookingId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "waitlistEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "waitlistEntry_organizationId_serviceId_status_desiredFrom_idx" ON "waitlistEntry"("organizationId", "serviceId", "status", "desiredFrom");

-- CreateIndex
CREATE INDEX "waitlistEntry_customerId_idx" ON "waitlistEntry"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "waitlistEntry_id_organizationId_key" ON "waitlistEntry"("id", "organizationId");

-- AddForeignKey
ALTER TABLE "waitlistEntry" ADD CONSTRAINT "waitlistEntry_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waitlistEntry" ADD CONSTRAINT "waitlistEntry_serviceId_organizationId_fkey" FOREIGN KEY ("serviceId", "organizationId") REFERENCES "service"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waitlistEntry" ADD CONSTRAINT "waitlistEntry_staffId_organizationId_fkey" FOREIGN KEY ("staffId", "organizationId") REFERENCES "staff"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waitlistEntry" ADD CONSTRAINT "waitlistEntry_customerId_organizationId_fkey" FOREIGN KEY ("customerId", "organizationId") REFERENCES "customer"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

