-- CreateEnum
CREATE TYPE "WriteOffStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationKind" ADD VALUE 'WRITE_OFF_ASKED';
ALTER TYPE "NotificationKind" ADD VALUE 'WRITE_OFF_DECIDED';

-- CreateTable
CREATE TABLE "invoice_write_offs" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "WriteOffStatus" NOT NULL DEFAULT 'PENDING',
    "requestedById" TEXT NOT NULL,
    "decisionNote" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_write_offs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_write_off_changes" (
    "id" TEXT NOT NULL,
    "writeOffId" TEXT NOT NULL,
    "fromStatus" "WriteOffStatus",
    "toStatus" "WriteOffStatus" NOT NULL,
    "note" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_write_off_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "invoice_write_offs_invoiceId_createdAt_idx" ON "invoice_write_offs"("invoiceId", "createdAt");

-- CreateIndex
CREATE INDEX "invoice_write_offs_status_createdAt_idx" ON "invoice_write_offs"("status", "createdAt");

-- CreateIndex
CREATE INDEX "invoice_write_offs_requestedById_idx" ON "invoice_write_offs"("requestedById");

-- CreateIndex
CREATE INDEX "invoice_write_offs_decidedById_idx" ON "invoice_write_offs"("decidedById");

-- CreateIndex
CREATE INDEX "invoice_write_offs_createdAt_idx" ON "invoice_write_offs"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_write_offs_invoiceId_key" ON "invoice_write_offs"("invoiceId") WHERE ("status" = 'PENDING');

-- CreateIndex
CREATE INDEX "invoice_write_off_changes_writeOffId_idx" ON "invoice_write_off_changes"("writeOffId");

-- CreateIndex
CREATE INDEX "invoice_write_off_changes_changedById_idx" ON "invoice_write_off_changes"("changedById");

-- CreateIndex
CREATE INDEX "invoice_write_off_changes_createdAt_idx" ON "invoice_write_off_changes"("createdAt");

-- AddForeignKey
ALTER TABLE "invoice_write_offs" ADD CONSTRAINT "invoice_write_offs_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_write_offs" ADD CONSTRAINT "invoice_write_offs_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_write_offs" ADD CONSTRAINT "invoice_write_offs_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_write_off_changes" ADD CONSTRAINT "invoice_write_off_changes_writeOffId_fkey" FOREIGN KEY ("writeOffId") REFERENCES "invoice_write_offs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_write_off_changes" ADD CONSTRAINT "invoice_write_off_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Write-off rules the database keeps (T-862, D-204). Prisma cannot express CHECK constraints, so they live in SQL only.
-- A decided or cancelled write-off carries who and when; a pending one carries none of them.
ALTER TABLE "invoice_write_offs"
  ADD CONSTRAINT "invoice_write_offs_amount_check" CHECK ("amountPaise" > 0),
  ADD CONSTRAINT "invoice_write_offs_reason_check" CHECK (length(btrim("reason")) > 0),
  ADD CONSTRAINT "invoice_write_offs_decision_check" CHECK (
    ("status" = 'PENDING' AND "decisionNote" IS NULL AND "decidedById" IS NULL AND "decidedAt" IS NULL)
    OR ("status" <> 'PENDING' AND "decidedById" IS NOT NULL AND "decidedAt" IS NOT NULL)
  ),
  ADD CONSTRAINT "invoice_write_offs_reject_note_check" CHECK ("status" <> 'REJECTED' OR "decisionNote" IS NOT NULL);
ALTER TABLE "invoice_write_off_changes"
  ADD CONSTRAINT "invoice_write_off_changes_step_check" CHECK (
    ("fromStatus" IS NULL AND "toStatus" = 'PENDING')
    OR ("fromStatus" = 'PENDING' AND "toStatus" <> 'PENDING')
  );
