
-- CreateEnum
CREATE TYPE "InvoiceDraftStatus" AS ENUM ('DRAFT', 'PENDING', 'APPROVED', 'REJECTED', 'ISSUED', 'CANCELLED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationKind" ADD VALUE 'INVOICE_APPROVAL_ASKED';
ALTER TYPE "NotificationKind" ADD VALUE 'INVOICE_APPROVAL_DECIDED';

-- CreateTable
CREATE TABLE "invoice_drafts" (
    "id" TEXT NOT NULL,
    "code" SERIAL NOT NULL,
    "clientId" TEXT NOT NULL,
    "joiningIds" TEXT[],
    "submissionIds" TEXT[],
    "invoiceDate" DATE,
    "dueDate" DATE,
    "notes" TEXT,
    "status" "InvoiceDraftStatus" NOT NULL DEFAULT 'DRAFT',
    "createdById" TEXT NOT NULL,
    "submittedById" TEXT,
    "submittedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "invoiceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_draft_changes" (
    "id" TEXT NOT NULL,
    "draftId" TEXT NOT NULL,
    "fromStatus" "InvoiceDraftStatus",
    "toStatus" "InvoiceDraftStatus" NOT NULL,
    "note" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_draft_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "invoice_drafts_code_key" ON "invoice_drafts"("code");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_drafts_invoiceId_key" ON "invoice_drafts"("invoiceId");

-- CreateIndex
CREATE INDEX "invoice_drafts_clientId_idx" ON "invoice_drafts"("clientId");

-- CreateIndex
CREATE INDEX "invoice_drafts_status_createdAt_idx" ON "invoice_drafts"("status", "createdAt");

-- CreateIndex
CREATE INDEX "invoice_drafts_createdById_idx" ON "invoice_drafts"("createdById");

-- CreateIndex
CREATE INDEX "invoice_drafts_submittedById_idx" ON "invoice_drafts"("submittedById");

-- CreateIndex
CREATE INDEX "invoice_drafts_decidedById_idx" ON "invoice_drafts"("decidedById");

-- CreateIndex
CREATE INDEX "invoice_drafts_createdAt_idx" ON "invoice_drafts"("createdAt");

-- CreateIndex
CREATE INDEX "invoice_draft_changes_draftId_createdAt_idx" ON "invoice_draft_changes"("draftId", "createdAt");

-- CreateIndex
CREATE INDEX "invoice_draft_changes_changedById_idx" ON "invoice_draft_changes"("changedById");

-- AddForeignKey
ALTER TABLE "invoice_drafts" ADD CONSTRAINT "invoice_drafts_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_drafts" ADD CONSTRAINT "invoice_drafts_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_drafts" ADD CONSTRAINT "invoice_drafts_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_drafts" ADD CONSTRAINT "invoice_drafts_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_drafts" ADD CONSTRAINT "invoice_drafts_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_draft_changes" ADD CONSTRAINT "invoice_draft_changes_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "invoice_drafts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_draft_changes" ADD CONSTRAINT "invoice_draft_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- An invoice is linked exactly when the draft is ISSUED, and a draft bills at least one candidate (T-856, D-252)
ALTER TABLE "invoice_drafts" ADD CONSTRAINT "invoice_drafts_issued_invoice_check"
  CHECK (("status" = 'ISSUED') = ("invoiceId" IS NOT NULL));
ALTER TABLE "invoice_drafts" ADD CONSTRAINT "invoice_drafts_lines_check"
  CHECK (cardinality("joiningIds") + cardinality("submissionIds") > 0);
