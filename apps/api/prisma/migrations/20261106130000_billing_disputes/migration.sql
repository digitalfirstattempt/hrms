-- CreateEnum
CREATE TYPE "BillingDisputeKind" AS ENUM ('DISPUTE', 'DEDUCTION');

-- CreateEnum
CREATE TYPE "BillingDisputeReason" AS ENUM ('RATE', 'DAYS', 'DUPLICATE', 'QUALITY', 'TAX', 'OTHER');

-- CreateEnum
CREATE TYPE "BillingDisputeStatus" AS ENUM ('OPEN', 'PENDING_APPROVAL', 'RESOLVED', 'UPHELD', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "BillingDisputeOutcome" AS ENUM ('CREDIT', 'DEBIT', 'NO_CHANGE');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationKind" ADD VALUE 'DISPUTE_ASKED';
ALTER TYPE "NotificationKind" ADD VALUE 'DISPUTE_DECIDED';

-- CreateTable
CREATE TABLE "billing_disputes" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "kind" "BillingDisputeKind" NOT NULL,
    "reason" "BillingDisputeReason" NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "status" "BillingDisputeStatus" NOT NULL DEFAULT 'OPEN',
    "raisedById" TEXT NOT NULL,
    "proposedOutcome" "BillingDisputeOutcome",
    "proposedAmountPaise" INTEGER,
    "proposedNote" TEXT,
    "proposedById" TEXT,
    "proposedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "noteId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "billing_disputes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_dispute_changes" (
    "id" TEXT NOT NULL,
    "disputeId" TEXT NOT NULL,
    "fromStatus" "BillingDisputeStatus",
    "toStatus" "BillingDisputeStatus" NOT NULL,
    "note" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "billing_dispute_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "billing_disputes_noteId_key" ON "billing_disputes"("noteId");

-- CreateIndex
CREATE INDEX "billing_disputes_invoiceId_createdAt_idx" ON "billing_disputes"("invoiceId", "createdAt");

-- CreateIndex
CREATE INDEX "billing_disputes_status_createdAt_idx" ON "billing_disputes"("status", "createdAt");

-- CreateIndex
CREATE INDEX "billing_disputes_raisedById_idx" ON "billing_disputes"("raisedById");

-- CreateIndex
CREATE INDEX "billing_disputes_proposedById_idx" ON "billing_disputes"("proposedById");

-- CreateIndex
CREATE INDEX "billing_disputes_decidedById_idx" ON "billing_disputes"("decidedById");

-- CreateIndex
CREATE INDEX "billing_disputes_createdAt_idx" ON "billing_disputes"("createdAt");

-- CreateIndex
CREATE INDEX "billing_dispute_changes_disputeId_idx" ON "billing_dispute_changes"("disputeId");

-- CreateIndex
CREATE INDEX "billing_dispute_changes_changedById_idx" ON "billing_dispute_changes"("changedById");

-- CreateIndex
CREATE INDEX "billing_dispute_changes_createdAt_idx" ON "billing_dispute_changes"("createdAt");

-- AddForeignKey
ALTER TABLE "billing_disputes" ADD CONSTRAINT "billing_disputes_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_disputes" ADD CONSTRAINT "billing_disputes_raisedById_fkey" FOREIGN KEY ("raisedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_disputes" ADD CONSTRAINT "billing_disputes_proposedById_fkey" FOREIGN KEY ("proposedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_disputes" ADD CONSTRAINT "billing_disputes_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_disputes" ADD CONSTRAINT "billing_disputes_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "invoice_notes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_dispute_changes" ADD CONSTRAINT "billing_dispute_changes_disputeId_fkey" FOREIGN KEY ("disputeId") REFERENCES "billing_disputes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_dispute_changes" ADD CONSTRAINT "billing_dispute_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Billing dispute rules the database keeps (T-909, D-378 to D-380). Prisma cannot express CHECK constraints, so they live in SQL only.
ALTER TABLE "billing_disputes"
  ADD CONSTRAINT "billing_disputes_amount_check" CHECK ("amountPaise" > 0),
  ADD CONSTRAINT "billing_disputes_description_check" CHECK (length(btrim("description")) > 0),
  ADD CONSTRAINT "billing_disputes_proposed_amount_check" CHECK ("proposedAmountPaise" IS NULL OR "proposedAmountPaise" > 0),
  -- A CREDIT or DEBIT proposal carries an amount; NO_CHANGE carries none.
  ADD CONSTRAINT "billing_disputes_proposal_check" CHECK (
    "proposedOutcome" IS NULL
    OR ("proposedOutcome" = 'NO_CHANGE' AND "proposedAmountPaise" IS NULL)
    OR ("proposedOutcome" <> 'NO_CHANGE' AND "proposedAmountPaise" IS NOT NULL)
  ),
  -- A note is linked exactly when the dispute is RESOLVED.
  ADD CONSTRAINT "billing_disputes_note_check" CHECK (("status" = 'RESOLVED') = ("noteId" IS NOT NULL)),
  -- A dispute waiting for approval, resolved or upheld has a proposal; one that is decided has a decider.
  ADD CONSTRAINT "billing_disputes_status_check" CHECK (
    ("status" NOT IN ('PENDING_APPROVAL', 'RESOLVED', 'UPHELD') OR ("proposedOutcome" IS NOT NULL AND "proposedById" IS NOT NULL))
    AND ("status" NOT IN ('RESOLVED', 'UPHELD') OR ("decidedById" IS NOT NULL AND "decidedAt" IS NOT NULL))
  );
