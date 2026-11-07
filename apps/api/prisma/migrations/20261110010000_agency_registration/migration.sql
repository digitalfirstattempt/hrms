-- CreateEnum
CREATE TYPE "AgencyRegistrationStatus" AS ENUM ('PENDING_VERIFICATION', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "agency_registrations" (
    "id" TEXT NOT NULL,
    "code" SERIAL NOT NULL,
    "agencyName" TEXT NOT NULL,
    "ownerName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "passwordHash" TEXT,
    "verifyTokenHash" TEXT,
    "verifyExpiresAt" TIMESTAMP(3),
    "verifySentAt" TIMESTAMP(3),
    "status" "AgencyRegistrationStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "verifiedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "agencyId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agency_registrations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agency_registrations_code_key" ON "agency_registrations"("code");

-- CreateIndex
CREATE UNIQUE INDEX "agency_registrations_verifyTokenHash_key" ON "agency_registrations"("verifyTokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "agency_registrations_agencyId_key" ON "agency_registrations"("agencyId");

-- CreateIndex
CREATE INDEX "agency_registrations_status_createdAt_idx" ON "agency_registrations"("status", "createdAt");

-- CreateIndex
CREATE INDEX "agency_registrations_decidedById_idx" ON "agency_registrations"("decidedById");

-- CreateIndex
CREATE UNIQUE INDEX "agency_registrations_email_key" ON "agency_registrations"("email") WHERE ("status" IN ('PENDING_VERIFICATION', 'PENDING_APPROVAL'));

-- AddForeignKey
ALTER TABLE "agency_registrations" ADD CONSTRAINT "agency_registrations_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agency_registrations" ADD CONSTRAINT "agency_registrations_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- An open row has no decision; an approval has who, when and the agency and no password left; a rejection has who, when and a reason (T-821, D-670).
ALTER TABLE "agency_registrations" ADD CONSTRAINT "agency_registrations_decision_check" CHECK (
  ("status" IN ('PENDING_VERIFICATION', 'PENDING_APPROVAL') AND "decidedAt" IS NULL AND "decidedById" IS NULL AND "agencyId" IS NULL AND "rejectionReason" IS NULL)
  OR ("status" = 'APPROVED' AND "decidedAt" IS NOT NULL AND "decidedById" IS NOT NULL AND "agencyId" IS NOT NULL AND "rejectionReason" IS NULL AND "passwordHash" IS NULL)
  OR ("status" = 'REJECTED' AND "decidedAt" IS NOT NULL AND "decidedById" IS NOT NULL AND "agencyId" IS NULL AND "rejectionReason" IS NOT NULL AND "passwordHash" IS NULL)
);

ALTER TABLE "agency_registrations" ADD CONSTRAINT "agency_registrations_email_lowercase" CHECK ("email" = lower("email"));
