-- CreateEnum
CREATE TYPE "ConsentPurpose" AS ENUM ('PROCESSING', 'CLIENT_SHARING');

-- CreateEnum
CREATE TYPE "ConsentStatus" AS ENUM ('GRANTED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "ConsentSource" AS ENUM ('VERBAL', 'WRITTEN', 'EMAIL', 'WHATSAPP');

-- CreateEnum
CREATE TYPE "PrivacyRequestKind" AS ENUM ('ACCESS', 'ERASURE');

-- CreateEnum
CREATE TYPE "PrivacyRequestStatus" AS ENUM ('OPEN', 'COMPLETED', 'REJECTED');

-- AlterTable
ALTER TABLE "candidates" ADD COLUMN     "erasedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "candidate_consent_events" (
    "id" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "purpose" "ConsentPurpose" NOT NULL,
    "status" "ConsentStatus" NOT NULL,
    "source" "ConsentSource" NOT NULL,
    "note" TEXT,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "candidate_consent_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "candidate_privacy_requests" (
    "id" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "kind" "PrivacyRequestKind" NOT NULL,
    "status" "PrivacyRequestStatus" NOT NULL DEFAULT 'OPEN',
    "note" TEXT,
    "requestedById" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolutionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "candidate_privacy_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "candidate_consent_events_candidateId_purpose_createdAt_idx" ON "candidate_consent_events"("candidateId", "purpose", "createdAt");

-- CreateIndex
CREATE INDEX "candidate_consent_events_recordedById_idx" ON "candidate_consent_events"("recordedById");

-- CreateIndex
CREATE INDEX "candidate_consent_events_createdAt_idx" ON "candidate_consent_events"("createdAt");

-- CreateIndex
CREATE INDEX "candidate_privacy_requests_candidateId_createdAt_idx" ON "candidate_privacy_requests"("candidateId", "createdAt");

-- CreateIndex
CREATE INDEX "candidate_privacy_requests_status_dueAt_idx" ON "candidate_privacy_requests"("status", "dueAt");

-- CreateIndex
CREATE INDEX "candidate_privacy_requests_requestedById_idx" ON "candidate_privacy_requests"("requestedById");

-- CreateIndex
CREATE INDEX "candidate_privacy_requests_resolvedById_idx" ON "candidate_privacy_requests"("resolvedById");

-- AddForeignKey
ALTER TABLE "candidate_consent_events" ADD CONSTRAINT "candidate_consent_events_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "candidates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_consent_events" ADD CONSTRAINT "candidate_consent_events_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_privacy_requests" ADD CONSTRAINT "candidate_privacy_requests_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "candidates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_privacy_requests" ADD CONSTRAINT "candidate_privacy_requests_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_privacy_requests" ADD CONSTRAINT "candidate_privacy_requests_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- One open request per candidate and kind.
CREATE UNIQUE INDEX "candidate_privacy_requests_open_key" ON "candidate_privacy_requests"("candidateId", "kind") WHERE ("status" = 'OPEN');

-- The resolved columns are all set or all null, and set exactly when the request is no longer open.
ALTER TABLE "candidate_privacy_requests" ADD CONSTRAINT "candidate_privacy_requests_resolved" CHECK (
  ("status" = 'OPEN' AND "resolvedById" IS NULL AND "resolvedAt" IS NULL AND "resolutionNote" IS NULL)
  OR ("status" <> 'OPEN' AND "resolvedAt" IS NOT NULL)
);

-- An erased candidate is archived, and only an erased one may hold a placeholder instead of a mobile number.
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_erased_archived" CHECK ("erasedAt" IS NULL OR "archivedAt" IS NOT NULL);
ALTER TABLE "candidates" DROP CONSTRAINT "candidates_phone_mobile";
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_phone_mobile" CHECK ("erasedAt" IS NOT NULL OR "phone" ~ '^[6-9][0-9]{9}$');
