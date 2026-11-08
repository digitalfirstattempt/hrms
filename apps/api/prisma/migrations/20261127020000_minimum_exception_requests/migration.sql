-- CreateEnum
CREATE TYPE "BillingMinimumRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "BillingMinimumAction" ADD VALUE 'REQUEST_SUBMITTED';
ALTER TYPE "BillingMinimumAction" ADD VALUE 'REQUEST_REJECTED';
ALTER TYPE "BillingMinimumAction" ADD VALUE 'REQUEST_WITHDRAWN';

-- CreateTable
CREATE TABLE "client_billing_minimum_requests" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "kind" "BillingMinimumExceptionKind" NOT NULL,
    "minMonthlyPaise" INTEGER,
    "minHeadcount" INTEGER,
    "reason" TEXT NOT NULL,
    "status" "BillingMinimumRequestStatus" NOT NULL DEFAULT 'PENDING',
    "requestedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "exceptionId" TEXT,

    CONSTRAINT "client_billing_minimum_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "client_billing_minimum_requests_exceptionId_key" ON "client_billing_minimum_requests"("exceptionId");

-- CreateIndex
CREATE INDEX "client_billing_minimum_requests_clientId_createdAt_idx" ON "client_billing_minimum_requests"("clientId", "createdAt");

-- CreateIndex
CREATE INDEX "client_billing_minimum_requests_status_idx" ON "client_billing_minimum_requests"("status");

-- CreateIndex
CREATE INDEX "client_billing_minimum_requests_requestedById_idx" ON "client_billing_minimum_requests"("requestedById");

-- CreateIndex
CREATE INDEX "client_billing_minimum_requests_decidedById_idx" ON "client_billing_minimum_requests"("decidedById");

-- CreateIndex
CREATE UNIQUE INDEX "client_billing_minimum_requests_clientId_month_key" ON "client_billing_minimum_requests"("clientId", "month") WHERE ("status" = 'PENDING');

-- AddForeignKey
ALTER TABLE "client_billing_minimum_requests" ADD CONSTRAINT "client_billing_minimum_requests_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_billing_minimum_requests" ADD CONSTRAINT "client_billing_minimum_requests_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_billing_minimum_requests" ADD CONSTRAINT "client_billing_minimum_requests_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_billing_minimum_requests" ADD CONSTRAINT "client_billing_minimum_requests_exceptionId_fkey" FOREIGN KEY ("exceptionId") REFERENCES "client_billing_minimum_exceptions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
