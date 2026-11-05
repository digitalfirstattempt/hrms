-- CreateEnum
CREATE TYPE "ClientOnboardingStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ClientOnboardingDocumentKind" AS ENUM ('GST_CERTIFICATE', 'PAN_CARD', 'INCORPORATION', 'ADDRESS_PROOF', 'AGREEMENT', 'OTHER');

-- CreateEnum
CREATE TYPE "ClientOnboardingEventKind" AS ENUM ('INVITED', 'REVOKED', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "client_onboarding_invites" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "companyHint" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_onboarding_invites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_onboarding_submissions" (
    "id" TEXT NOT NULL,
    "code" SERIAL NOT NULL,
    "inviteId" TEXT NOT NULL,
    "status" "ClientOnboardingStatus" NOT NULL DEFAULT 'PENDING',
    "companyName" TEXT NOT NULL,
    "industry" TEXT,
    "gstin" TEXT,
    "address" TEXT,
    "city" TEXT,
    "state" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "clientId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_onboarding_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_onboarding_contacts" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "designation" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_onboarding_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_onboarding_documents" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "kind" "ClientOnboardingDocumentKind" NOT NULL,
    "key" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_onboarding_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_onboarding_events" (
    "id" TEXT NOT NULL,
    "inviteId" TEXT NOT NULL,
    "submissionId" TEXT,
    "kind" "ClientOnboardingEventKind" NOT NULL,
    "reason" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_onboarding_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "client_onboarding_invites_tokenHash_key" ON "client_onboarding_invites"("tokenHash");

-- CreateIndex
CREATE INDEX "client_onboarding_invites_createdById_createdAt_idx" ON "client_onboarding_invites"("createdById", "createdAt");

-- CreateIndex
CREATE INDEX "client_onboarding_invites_revokedById_idx" ON "client_onboarding_invites"("revokedById");

-- CreateIndex
CREATE INDEX "client_onboarding_invites_createdAt_idx" ON "client_onboarding_invites"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "client_onboarding_submissions_code_key" ON "client_onboarding_submissions"("code");

-- CreateIndex
CREATE UNIQUE INDEX "client_onboarding_submissions_inviteId_key" ON "client_onboarding_submissions"("inviteId");

-- CreateIndex
CREATE UNIQUE INDEX "client_onboarding_submissions_clientId_key" ON "client_onboarding_submissions"("clientId");

-- CreateIndex
CREATE INDEX "client_onboarding_submissions_status_createdAt_idx" ON "client_onboarding_submissions"("status", "createdAt");

-- CreateIndex
CREATE INDEX "client_onboarding_submissions_decidedById_idx" ON "client_onboarding_submissions"("decidedById");

-- CreateIndex
CREATE INDEX "client_onboarding_contacts_submissionId_idx" ON "client_onboarding_contacts"("submissionId");

-- CreateIndex
CREATE INDEX "client_onboarding_documents_submissionId_idx" ON "client_onboarding_documents"("submissionId");

-- CreateIndex
CREATE INDEX "client_onboarding_events_inviteId_idx" ON "client_onboarding_events"("inviteId");

-- CreateIndex
CREATE INDEX "client_onboarding_events_submissionId_idx" ON "client_onboarding_events"("submissionId");

-- CreateIndex
CREATE INDEX "client_onboarding_events_changedById_idx" ON "client_onboarding_events"("changedById");

-- CreateIndex
CREATE INDEX "client_onboarding_events_createdAt_idx" ON "client_onboarding_events"("createdAt");

-- AddForeignKey
ALTER TABLE "client_onboarding_invites" ADD CONSTRAINT "client_onboarding_invites_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_onboarding_invites" ADD CONSTRAINT "client_onboarding_invites_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_onboarding_submissions" ADD CONSTRAINT "client_onboarding_submissions_inviteId_fkey" FOREIGN KEY ("inviteId") REFERENCES "client_onboarding_invites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_onboarding_submissions" ADD CONSTRAINT "client_onboarding_submissions_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_onboarding_submissions" ADD CONSTRAINT "client_onboarding_submissions_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_onboarding_contacts" ADD CONSTRAINT "client_onboarding_contacts_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "client_onboarding_submissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_onboarding_documents" ADD CONSTRAINT "client_onboarding_documents_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "client_onboarding_submissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_onboarding_events" ADD CONSTRAINT "client_onboarding_events_inviteId_fkey" FOREIGN KEY ("inviteId") REFERENCES "client_onboarding_invites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_onboarding_events" ADD CONSTRAINT "client_onboarding_events_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "client_onboarding_submissions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_onboarding_events" ADD CONSTRAINT "client_onboarding_events_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A link's token hash is lower-case hex SHA-256 (T-830, D-315).
ALTER TABLE "client_onboarding_invites" ADD CONSTRAINT "client_onboarding_invites_token_hash_hex" CHECK ("tokenHash" ~ '^[0-9a-f]{64}$');

-- A pending submission has no decision, a rejection has a reason, an approval has a decision time (T-830, D-315). The people and the client are SET NULL on delete, so they are not required here.
ALTER TABLE "client_onboarding_submissions" ADD CONSTRAINT "client_onboarding_submissions_decision_shape" CHECK (
  ("status" = 'PENDING' AND "decidedAt" IS NULL AND "rejectionReason" IS NULL AND "clientId" IS NULL)
  OR ("status" = 'APPROVED' AND "decidedAt" IS NOT NULL AND "rejectionReason" IS NULL)
  OR ("status" = 'REJECTED' AND "decidedAt" IS NOT NULL AND "rejectionReason" IS NOT NULL AND "clientId" IS NULL)
);

-- A document is at most 2 MB and has a positive size (T-830, D-315).
ALTER TABLE "client_onboarding_documents" ADD CONSTRAINT "client_onboarding_documents_size_range" CHECK ("sizeBytes" > 0 AND "sizeBytes" <= 2097152);
