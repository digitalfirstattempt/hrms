-- CreateEnum
CREATE TYPE "VendorType" AS ENUM ('FREELANCER', 'AGENCY');

-- CreateEnum
CREATE TYPE "VendorRegistrationSource" AS ENUM ('STAFF', 'PUBLIC_LINK', 'SHARED_LINK');

-- CreateEnum
CREATE TYPE "VendorVerificationStatus" AS ENUM ('PENDING_REVIEW', 'IN_VERIFICATION', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "VendorVerificationStepKind" AS ENUM ('IDENTITY', 'TAX', 'BANK');

-- CreateEnum
CREATE TYPE "VendorStepStatus" AS ENUM ('PENDING', 'VERIFIED', 'FAILED');

-- CreateEnum
CREATE TYPE "VendorVerificationEventKind" AS ENUM ('SUBMITTED', 'STARTED', 'STEP_VERIFIED', 'STEP_FAILED', 'APPROVED', 'REJECTED', 'REOPENED');

-- CreateEnum
CREATE TYPE "VendorIdentityField" AS ENUM ('AADHAAR', 'PAN', 'COMPANY_PAN', 'BANK_ACCOUNT', 'BANK_NAME', 'IFSC', 'ACCOUNT_HOLDER_NAME', 'AUTHORIZED_PERSON_NAME');

-- CreateEnum
CREATE TYPE "VendorIdentityEventKind" AS ENUM ('REVEALED', 'CHANGED');

-- AlterTable
ALTER TABLE "vendors" ADD COLUMN     "registrationSource" "VendorRegistrationSource" NOT NULL DEFAULT 'STAFF',
ADD COLUMN     "vendorType" "VendorType" NOT NULL DEFAULT 'AGENCY',
ADD COLUMN     "verificationStatus" "VendorVerificationStatus" NOT NULL DEFAULT 'APPROVED';

-- CreateTable
CREATE TABLE "vendor_identities" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "aadhaarCipher" TEXT,
    "panCipher" TEXT,
    "companyPanCipher" TEXT,
    "bankAccountCipher" TEXT,
    "authorizedPersonName" TEXT,
    "bankName" TEXT,
    "ifsc" TEXT,
    "accountHolderName" TEXT,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_identities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_identity_events" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "field" "VendorIdentityField" NOT NULL,
    "kind" "VendorIdentityEventKind" NOT NULL,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_identity_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_verification_steps" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "step" "VendorVerificationStepKind" NOT NULL,
    "status" "VendorStepStatus" NOT NULL,
    "note" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_verification_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_verification_events" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "kind" "VendorVerificationEventKind" NOT NULL,
    "step" "VendorVerificationStepKind",
    "fromStatus" "VendorVerificationStatus",
    "toStatus" "VendorVerificationStatus",
    "reason" TEXT,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_verification_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "vendor_identities_vendorId_key" ON "vendor_identities"("vendorId");

-- CreateIndex
CREATE INDEX "vendor_identities_updatedById_idx" ON "vendor_identities"("updatedById");

-- CreateIndex
CREATE INDEX "vendor_identity_events_vendorId_createdAt_idx" ON "vendor_identity_events"("vendorId", "createdAt");

-- CreateIndex
CREATE INDEX "vendor_identity_events_actorId_idx" ON "vendor_identity_events"("actorId");

-- CreateIndex
CREATE INDEX "vendor_verification_steps_decidedById_idx" ON "vendor_verification_steps"("decidedById");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_verification_steps_vendorId_step_key" ON "vendor_verification_steps"("vendorId", "step");

-- CreateIndex
CREATE INDEX "vendor_verification_events_vendorId_createdAt_idx" ON "vendor_verification_events"("vendorId", "createdAt");

-- CreateIndex
CREATE INDEX "vendor_verification_events_actorId_idx" ON "vendor_verification_events"("actorId");

-- CreateIndex
CREATE INDEX "vendors_verificationStatus_idx" ON "vendors"("verificationStatus");

-- AddForeignKey
ALTER TABLE "vendor_identities" ADD CONSTRAINT "vendor_identities_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_identities" ADD CONSTRAINT "vendor_identities_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_identity_events" ADD CONSTRAINT "vendor_identity_events_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_identity_events" ADD CONSTRAINT "vendor_identity_events_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_verification_steps" ADD CONSTRAINT "vendor_verification_steps_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_verification_steps" ADD CONSTRAINT "vendor_verification_steps_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_verification_events" ADD CONSTRAINT "vendor_verification_events_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_verification_events" ADD CONSTRAINT "vendor_verification_events_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
