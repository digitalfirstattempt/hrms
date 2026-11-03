-- CreateEnum
CREATE TYPE "PaymentCommitmentStatus" AS ENUM ('OPEN', 'KEPT', 'BROKEN', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CollectionEscalationStatus" AS ENUM ('OPEN', 'RESOLVED');

-- CreateTable
CREATE TABLE "payment_commitments" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "promisedOn" DATE NOT NULL,
    "note" TEXT,
    "status" "PaymentCommitmentStatus" NOT NULL DEFAULT 'OPEN',
    "createdById" TEXT NOT NULL,
    "closeNote" TEXT,
    "closedById" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_commitments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_commitment_changes" (
    "id" TEXT NOT NULL,
    "commitmentId" TEXT NOT NULL,
    "fromStatus" "PaymentCommitmentStatus",
    "toStatus" "PaymentCommitmentStatus" NOT NULL,
    "note" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_commitment_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collection_escalations" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "status" "CollectionEscalationStatus" NOT NULL DEFAULT 'OPEN',
    "raisedById" TEXT NOT NULL,
    "resolutionNote" TEXT,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "collection_escalations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collection_escalation_changes" (
    "id" TEXT NOT NULL,
    "escalationId" TEXT NOT NULL,
    "fromStatus" "CollectionEscalationStatus",
    "toStatus" "CollectionEscalationStatus" NOT NULL,
    "note" TEXT NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "collection_escalation_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payment_commitments_invoiceId_createdAt_idx" ON "payment_commitments"("invoiceId", "createdAt");

-- CreateIndex
CREATE INDEX "payment_commitments_status_promisedOn_idx" ON "payment_commitments"("status", "promisedOn");

-- CreateIndex
CREATE INDEX "payment_commitments_createdById_idx" ON "payment_commitments"("createdById");

-- CreateIndex
CREATE INDEX "payment_commitments_closedById_idx" ON "payment_commitments"("closedById");

-- CreateIndex
CREATE UNIQUE INDEX "payment_commitments_invoiceId_key" ON "payment_commitments"("invoiceId") WHERE ("status" = 'OPEN');

-- CreateIndex
CREATE INDEX "payment_commitment_changes_commitmentId_idx" ON "payment_commitment_changes"("commitmentId");

-- CreateIndex
CREATE INDEX "payment_commitment_changes_changedById_idx" ON "payment_commitment_changes"("changedById");

-- CreateIndex
CREATE INDEX "collection_escalations_invoiceId_createdAt_idx" ON "collection_escalations"("invoiceId", "createdAt");

-- CreateIndex
CREATE INDEX "collection_escalations_status_createdAt_idx" ON "collection_escalations"("status", "createdAt");

-- CreateIndex
CREATE INDEX "collection_escalations_raisedById_idx" ON "collection_escalations"("raisedById");

-- CreateIndex
CREATE INDEX "collection_escalations_resolvedById_idx" ON "collection_escalations"("resolvedById");

-- CreateIndex
CREATE UNIQUE INDEX "collection_escalations_invoiceId_key" ON "collection_escalations"("invoiceId") WHERE ("status" = 'OPEN');

-- CreateIndex
CREATE INDEX "collection_escalation_changes_escalationId_idx" ON "collection_escalation_changes"("escalationId");

-- CreateIndex
CREATE INDEX "collection_escalation_changes_changedById_idx" ON "collection_escalation_changes"("changedById");

-- AddForeignKey
ALTER TABLE "payment_commitments" ADD CONSTRAINT "payment_commitments_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_commitments" ADD CONSTRAINT "payment_commitments_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_commitments" ADD CONSTRAINT "payment_commitments_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_commitment_changes" ADD CONSTRAINT "payment_commitment_changes_commitmentId_fkey" FOREIGN KEY ("commitmentId") REFERENCES "payment_commitments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_commitment_changes" ADD CONSTRAINT "payment_commitment_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_escalations" ADD CONSTRAINT "collection_escalations_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_escalations" ADD CONSTRAINT "collection_escalations_raisedById_fkey" FOREIGN KEY ("raisedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_escalations" ADD CONSTRAINT "collection_escalations_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_escalation_changes" ADD CONSTRAINT "collection_escalation_changes_escalationId_fkey" FOREIGN KEY ("escalationId") REFERENCES "collection_escalations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_escalation_changes" ADD CONSTRAINT "collection_escalation_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
