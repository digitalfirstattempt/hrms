-- CreateEnum
CREATE TYPE "BillingMinimumExceptionKind" AS ENUM ('WAIVED', 'OVERRIDE');

-- CreateEnum
CREATE TYPE "BillingMinimumAction" AS ENUM ('TERMS_SET', 'EXCEPTION_ADDED', 'EXCEPTION_CANCELLED');

-- AlterEnum
ALTER TYPE "InvoiceLineKind" ADD VALUE 'STAFFING_MINIMUM';

-- CreateTable
CREATE TABLE "client_billing_minimums" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "minMonthlyPaise" INTEGER,
    "minHeadcount" INTEGER,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_billing_minimums_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_billing_minimum_exceptions" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "kind" "BillingMinimumExceptionKind" NOT NULL,
    "minMonthlyPaise" INTEGER,
    "minHeadcount" INTEGER,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_billing_minimum_exceptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_billing_minimum_changes" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "action" "BillingMinimumAction" NOT NULL,
    "month" DATE,
    "fromMinMonthlyPaise" INTEGER,
    "toMinMonthlyPaise" INTEGER,
    "fromMinHeadcount" INTEGER,
    "toMinHeadcount" INTEGER,
    "note" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_billing_minimum_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "client_billing_minimums_clientId_key" ON "client_billing_minimums"("clientId");

-- CreateIndex
CREATE INDEX "client_billing_minimums_updatedById_idx" ON "client_billing_minimums"("updatedById");

-- CreateIndex
CREATE INDEX "client_billing_minimum_exceptions_clientId_month_idx" ON "client_billing_minimum_exceptions"("clientId", "month");

-- CreateIndex
CREATE INDEX "client_billing_minimum_exceptions_createdById_idx" ON "client_billing_minimum_exceptions"("createdById");

-- CreateIndex
CREATE INDEX "client_billing_minimum_exceptions_cancelledById_idx" ON "client_billing_minimum_exceptions"("cancelledById");

-- CreateIndex
CREATE UNIQUE INDEX "client_billing_minimum_exceptions_clientId_month_key" ON "client_billing_minimum_exceptions"("clientId", "month") WHERE ("cancelledAt" IS NULL);

-- CreateIndex
CREATE INDEX "client_billing_minimum_changes_clientId_createdAt_idx" ON "client_billing_minimum_changes"("clientId", "createdAt");

-- CreateIndex
CREATE INDEX "client_billing_minimum_changes_changedById_idx" ON "client_billing_minimum_changes"("changedById");

-- AddForeignKey
ALTER TABLE "client_billing_minimums" ADD CONSTRAINT "client_billing_minimums_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_billing_minimums" ADD CONSTRAINT "client_billing_minimums_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_billing_minimum_exceptions" ADD CONSTRAINT "client_billing_minimum_exceptions_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_billing_minimum_exceptions" ADD CONSTRAINT "client_billing_minimum_exceptions_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_billing_minimum_exceptions" ADD CONSTRAINT "client_billing_minimum_exceptions_cancelledById_fkey" FOREIGN KEY ("cancelledById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_billing_minimum_changes" ADD CONSTRAINT "client_billing_minimum_changes_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_billing_minimum_changes" ADD CONSTRAINT "client_billing_minimum_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
