-- CreateEnum
CREATE TYPE "ClientProspectStage" AS ENUM ('NEW', 'CONTACTED', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST');

-- CreateEnum
CREATE TYPE "InquirySource" AS ENUM ('WEBSITE', 'REFERRAL', 'MANUAL', 'OTHER');

-- CreateTable
CREATE TABLE "client_prospects" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "contactName" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "industry" TEXT,
    "location" TEXT,
    "source" "InquirySource" NOT NULL,
    "notes" TEXT,
    "stage" "ClientProspectStage" NOT NULL DEFAULT 'NEW',
    "lostReason" TEXT,
    "ownerId" TEXT NOT NULL,
    "inquiryId" TEXT,
    "clientId" TEXT,
    "convertedAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_prospects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_prospect_changes" (
    "id" TEXT NOT NULL,
    "prospectId" TEXT NOT NULL,
    "fromStage" "ClientProspectStage",
    "toStage" "ClientProspectStage" NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_prospect_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_inquiries" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "source" "InquirySource" NOT NULL,
    "name" TEXT NOT NULL,
    "company" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "message" TEXT NOT NULL,
    "assigneeId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_inquiries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_inquiry_routes" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "source" "InquirySource" NOT NULL,
    "assigneeId" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_inquiry_routes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "client_prospects_inquiryId_key" ON "client_prospects"("inquiryId");

-- CreateIndex
CREATE UNIQUE INDEX "client_prospects_clientId_key" ON "client_prospects"("clientId");

-- CreateIndex
CREATE INDEX "client_prospects_agencyId_stage_idx" ON "client_prospects"("agencyId", "stage");

-- CreateIndex
CREATE INDEX "client_prospects_ownerId_createdAt_idx" ON "client_prospects"("ownerId", "createdAt");

-- CreateIndex
CREATE INDEX "client_prospect_changes_prospectId_createdAt_idx" ON "client_prospect_changes"("prospectId", "createdAt");

-- CreateIndex
CREATE INDEX "client_inquiries_agencyId_createdAt_idx" ON "client_inquiries"("agencyId", "createdAt");

-- CreateIndex
CREATE INDEX "client_inquiries_assigneeId_createdAt_idx" ON "client_inquiries"("assigneeId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "client_inquiry_routes_agencyId_source_key" ON "client_inquiry_routes"("agencyId", "source");

-- AddForeignKey
ALTER TABLE "client_prospects" ADD CONSTRAINT "client_prospects_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_prospects" ADD CONSTRAINT "client_prospects_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "client_inquiries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_prospects" ADD CONSTRAINT "client_prospects_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_prospect_changes" ADD CONSTRAINT "client_prospect_changes_prospectId_fkey" FOREIGN KEY ("prospectId") REFERENCES "client_prospects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_prospect_changes" ADD CONSTRAINT "client_prospect_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_inquiries" ADD CONSTRAINT "client_inquiries_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_inquiry_routes" ADD CONSTRAINT "client_inquiry_routes_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A converted prospect is WON and has both a client and a time; a lost reason belongs to LOST only (T-1641, D-1641).
ALTER TABLE "client_prospects"
  ADD CONSTRAINT "client_prospects_converted_complete"
    CHECK (("clientId" IS NULL) = ("convertedAt" IS NULL)),
  ADD CONSTRAINT "client_prospects_converted_won"
    CHECK ("clientId" IS NULL OR "stage" = 'WON'),
  ADD CONSTRAINT "client_prospects_lost_reason"
    CHECK ("lostReason" IS NULL OR "stage" = 'LOST'),
  ADD CONSTRAINT "client_prospects_phone_mobile"
    CHECK ("phone" IS NULL OR "phone" ~ '^[6-9][0-9]{9}$');
