-- CreateEnum
CREATE TYPE "VendorTicketKind" AS ENUM ('SUBMISSION', 'PAYOUT');

-- CreateEnum
CREATE TYPE "VendorTicketStatus" AS ENUM ('OPEN', 'IN_REVIEW', 'RESOLVED', 'REJECTED');

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'VENDOR_TICKET_RAISED';

-- CreateTable
CREATE TABLE "vendor_tickets" (
    "id" TEXT NOT NULL,
    "code" SERIAL NOT NULL,
    "vendorId" TEXT NOT NULL,
    "kind" "VendorTicketKind" NOT NULL,
    "candidateId" TEXT,
    "payoutId" TEXT,
    "subject" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" "VendorTicketStatus" NOT NULL DEFAULT 'OPEN',
    "resolutionNote" TEXT,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_ticket_evidence" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_ticket_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_ticket_changes" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "fromStatus" "VendorTicketStatus",
    "toStatus" "VendorTicketStatus" NOT NULL,
    "note" TEXT,
    "changedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_ticket_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "vendor_tickets_code_key" ON "vendor_tickets"("code");

-- CreateIndex
CREATE INDEX "vendor_tickets_vendorId_createdAt_idx" ON "vendor_tickets"("vendorId", "createdAt");

-- CreateIndex
CREATE INDEX "vendor_tickets_status_createdAt_idx" ON "vendor_tickets"("status", "createdAt");

-- CreateIndex
CREATE INDEX "vendor_tickets_candidateId_idx" ON "vendor_tickets"("candidateId");

-- CreateIndex
CREATE INDEX "vendor_tickets_payoutId_idx" ON "vendor_tickets"("payoutId");

-- CreateIndex
CREATE INDEX "vendor_tickets_resolvedById_idx" ON "vendor_tickets"("resolvedById");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_tickets_candidateId_key" ON "vendor_tickets"("candidateId") WHERE ("status" IN ('OPEN', 'IN_REVIEW'));

-- CreateIndex
CREATE UNIQUE INDEX "vendor_tickets_payoutId_key" ON "vendor_tickets"("payoutId") WHERE ("status" IN ('OPEN', 'IN_REVIEW'));

-- CreateIndex
CREATE INDEX "vendor_ticket_evidence_ticketId_idx" ON "vendor_ticket_evidence"("ticketId");

-- CreateIndex
CREATE INDEX "vendor_ticket_evidence_uploadedById_idx" ON "vendor_ticket_evidence"("uploadedById");

-- CreateIndex
CREATE INDEX "vendor_ticket_changes_ticketId_idx" ON "vendor_ticket_changes"("ticketId");

-- CreateIndex
CREATE INDEX "vendor_ticket_changes_changedById_idx" ON "vendor_ticket_changes"("changedById");

-- CreateIndex
CREATE INDEX "vendor_ticket_changes_createdAt_idx" ON "vendor_ticket_changes"("createdAt");

-- AddForeignKey
ALTER TABLE "vendor_tickets" ADD CONSTRAINT "vendor_tickets_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_tickets" ADD CONSTRAINT "vendor_tickets_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "candidates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_tickets" ADD CONSTRAINT "vendor_tickets_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "vendor_payouts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_tickets" ADD CONSTRAINT "vendor_tickets_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_ticket_evidence" ADD CONSTRAINT "vendor_ticket_evidence_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "vendor_tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_ticket_evidence" ADD CONSTRAINT "vendor_ticket_evidence_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_ticket_changes" ADD CONSTRAINT "vendor_ticket_changes_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "vendor_tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_ticket_changes" ADD CONSTRAINT "vendor_ticket_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
