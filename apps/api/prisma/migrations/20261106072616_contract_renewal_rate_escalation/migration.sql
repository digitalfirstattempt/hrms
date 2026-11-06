-- CreateEnum
CREATE TYPE "RateEscalationKind" AS ENUM ('PERCENT', 'FIXED_TERMS');

-- CreateEnum
CREATE TYPE "RateEscalationStatus" AS ENUM ('ACTIVE', 'ENDED');

-- CreateEnum
CREATE TYPE "RateEscalationAction" AS ENUM ('CREATED', 'PROPOSED', 'SKIPPED', 'ENDED');

-- CreateEnum
CREATE TYPE "AgreementRenewalStatus" AS ENUM ('RENEWED', 'NOT_RENEWING', 'LAPSED');

-- AlterTable
ALTER TABLE "client_agreements" ADD COLUMN     "renewalStatus" "AgreementRenewalStatus";

-- CreateTable
CREATE TABLE "client_rate_escalations" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "kind" "RateEscalationKind" NOT NULL,
    "basisPoints" INTEGER,
    "model" "ClientCommercialModel",
    "feePaise" INTEGER,
    "feeBasisPoints" INTEGER,
    "minFeePaise" INTEGER,
    "feeBase" "StaffingFeeBase",
    "feeRules" JSONB,
    "anchorOn" DATE NOT NULL,
    "nextOn" DATE NOT NULL,
    "repeatMonths" INTEGER,
    "proposeFrom" DATE NOT NULL,
    "leadDays" INTEGER NOT NULL DEFAULT 30,
    "status" "RateEscalationStatus" NOT NULL DEFAULT 'ACTIVE',
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_rate_escalations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_rate_escalation_changes" (
    "id" TEXT NOT NULL,
    "escalationId" TEXT NOT NULL,
    "action" "RateEscalationAction" NOT NULL,
    "occurrenceOn" DATE,
    "revisionId" TEXT,
    "note" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_rate_escalation_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_agreement_renewal_changes" (
    "id" TEXT NOT NULL,
    "agreementId" TEXT NOT NULL,
    "fromStatus" "AgreementRenewalStatus",
    "toStatus" "AgreementRenewalStatus" NOT NULL,
    "previousExpiresOn" DATE,
    "newExpiresOn" DATE,
    "previousEffectiveOn" DATE,
    "newEffectiveOn" DATE,
    "versionNumber" INTEGER,
    "note" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_agreement_renewal_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_rate_escalations_clientId_status_idx" ON "client_rate_escalations"("clientId", "status");

-- CreateIndex
CREATE INDEX "client_rate_escalations_status_proposeFrom_idx" ON "client_rate_escalations"("status", "proposeFrom");

-- CreateIndex
CREATE INDEX "client_rate_escalations_createdById_idx" ON "client_rate_escalations"("createdById");

-- CreateIndex
CREATE UNIQUE INDEX "client_rate_escalations_clientId_key" ON "client_rate_escalations"("clientId") WHERE ("status" = 'ACTIVE');

-- CreateIndex
CREATE INDEX "client_rate_escalation_changes_escalationId_createdAt_idx" ON "client_rate_escalation_changes"("escalationId", "createdAt");

-- CreateIndex
CREATE INDEX "client_rate_escalation_changes_revisionId_idx" ON "client_rate_escalation_changes"("revisionId");

-- CreateIndex
CREATE INDEX "client_rate_escalation_changes_changedById_idx" ON "client_rate_escalation_changes"("changedById");

-- CreateIndex
CREATE INDEX "client_agreement_renewal_changes_agreementId_createdAt_idx" ON "client_agreement_renewal_changes"("agreementId", "createdAt");

-- CreateIndex
CREATE INDEX "client_agreement_renewal_changes_changedById_idx" ON "client_agreement_renewal_changes"("changedById");

-- AddForeignKey
ALTER TABLE "client_rate_escalations" ADD CONSTRAINT "client_rate_escalations_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_rate_escalations" ADD CONSTRAINT "client_rate_escalations_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_rate_escalation_changes" ADD CONSTRAINT "client_rate_escalation_changes_escalationId_fkey" FOREIGN KEY ("escalationId") REFERENCES "client_rate_escalations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_rate_escalation_changes" ADD CONSTRAINT "client_rate_escalation_changes_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "client_fee_revisions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_rate_escalation_changes" ADD CONSTRAINT "client_rate_escalation_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_agreement_renewal_changes" ADD CONSTRAINT "client_agreement_renewal_changes_agreementId_fkey" FOREIGN KEY ("agreementId") REFERENCES "client_agreements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_agreement_renewal_changes" ADD CONSTRAINT "client_agreement_renewal_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
