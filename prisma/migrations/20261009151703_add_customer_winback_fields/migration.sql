-- AlterTable
ALTER TABLE "customer" ADD COLUMN     "lastWinbackNudgeAt" TIMESTAMPTZ,
ADD COLUMN     "marketingConsentAt" TIMESTAMPTZ;
