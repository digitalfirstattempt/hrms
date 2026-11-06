-- CreateEnum
CREATE TYPE "DeploymentEventKind" AS ENUM ('JOINING_CONFIRMED', 'TRANSFER_OUT', 'TRANSFER_IN', 'EXIT', 'SETTLEMENT_RECALCULATED', 'SETTLEMENT_APPROVED');

-- CreateEnum
CREATE TYPE "SettlementStatus" AS ENUM ('DRAFT', 'APPROVED');

-- AlterTable
ALTER TABLE "employee_deployments" ADD COLUMN     "joiningConfirmedOn" DATE;

-- CreateTable
CREATE TABLE "employee_deployment_events" (
    "id" TEXT NOT NULL,
    "deploymentId" TEXT NOT NULL,
    "kind" "DeploymentEventKind" NOT NULL,
    "effectiveOn" DATE NOT NULL,
    "reason" TEXT,
    "relatedDeploymentId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_deployment_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deployment_settlements" (
    "id" TEXT NOT NULL,
    "deploymentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" "SettlementStatus" NOT NULL DEFAULT 'DRAFT',
    "lastWorkingDay" DATE NOT NULL,
    "month" DATE NOT NULL,
    "monthlySalaryPaise" INTEGER NOT NULL,
    "workedDays" INTEGER NOT NULL,
    "workingDays" INTEGER NOT NULL,
    "coveredByPayslip" BOOLEAN NOT NULL DEFAULT false,
    "salaryDuePaise" INTEGER NOT NULL,
    "unpaidLeaveHalfDays" INTEGER NOT NULL DEFAULT 0,
    "unpaidLeavePaise" INTEGER NOT NULL DEFAULT 0,
    "deductionsPaise" INTEGER NOT NULL DEFAULT 0,
    "deductionLines" JSONB NOT NULL,
    "netPaise" INTEGER NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT NOT NULL,
    "approvedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "deployment_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "employee_deployment_events_deploymentId_createdAt_idx" ON "employee_deployment_events"("deploymentId", "createdAt");

-- CreateIndex
CREATE INDEX "employee_deployment_events_createdById_idx" ON "employee_deployment_events"("createdById");

-- CreateIndex
CREATE UNIQUE INDEX "deployment_settlements_deploymentId_key" ON "deployment_settlements"("deploymentId");

-- CreateIndex
CREATE INDEX "deployment_settlements_userId_idx" ON "deployment_settlements"("userId");

-- CreateIndex
CREATE INDEX "deployment_settlements_status_idx" ON "deployment_settlements"("status");

-- CreateIndex
CREATE INDEX "deployment_settlements_createdById_idx" ON "deployment_settlements"("createdById");

-- CreateIndex
CREATE INDEX "deployment_settlements_approvedById_idx" ON "deployment_settlements"("approvedById");

-- AddForeignKey
ALTER TABLE "employee_deployment_events" ADD CONSTRAINT "employee_deployment_events_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES "employee_deployments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_deployment_events" ADD CONSTRAINT "employee_deployment_events_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployment_settlements" ADD CONSTRAINT "deployment_settlements_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES "employee_deployments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployment_settlements" ADD CONSTRAINT "deployment_settlements_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployment_settlements" ADD CONSTRAINT "deployment_settlements_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployment_settlements" ADD CONSTRAINT "deployment_settlements_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
