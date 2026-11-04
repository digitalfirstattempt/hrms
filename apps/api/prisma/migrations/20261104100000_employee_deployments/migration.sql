-- CreateEnum
CREATE TYPE "DeploymentStatus" AS ENUM ('ACTIVE', 'ON_HOLD', 'ENDED');

-- CreateTable
CREATE TABLE "employee_deployments" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "agreementId" TEXT,
    "site" TEXT NOT NULL,
    "branch" TEXT,
    "department" TEXT,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE,
    "status" "DeploymentStatus" NOT NULL DEFAULT 'ACTIVE',
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_deployments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_deployment_changes" (
    "id" TEXT NOT NULL,
    "deploymentId" TEXT NOT NULL,
    "fromStatus" "DeploymentStatus",
    "toStatus" "DeploymentStatus" NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_deployment_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "employee_deployments_clientId_status_idx" ON "employee_deployments"("clientId", "status");

-- CreateIndex
CREATE INDEX "employee_deployments_userId_status_idx" ON "employee_deployments"("userId", "status");

-- CreateIndex
CREATE INDEX "employee_deployments_agreementId_idx" ON "employee_deployments"("agreementId");

-- CreateIndex
CREATE INDEX "employee_deployments_createdById_idx" ON "employee_deployments"("createdById");

-- CreateIndex
CREATE UNIQUE INDEX "employee_deployments_userId_key" ON "employee_deployments"("userId") WHERE ("status" = 'ACTIVE');

-- CreateIndex
CREATE INDEX "employee_deployment_changes_deploymentId_createdAt_idx" ON "employee_deployment_changes"("deploymentId", "createdAt");

-- CreateIndex
CREATE INDEX "employee_deployment_changes_changedById_idx" ON "employee_deployment_changes"("changedById");

-- AddForeignKey
ALTER TABLE "employee_deployments" ADD CONSTRAINT "employee_deployments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_deployments" ADD CONSTRAINT "employee_deployments_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_deployments" ADD CONSTRAINT "employee_deployments_agreementId_fkey" FOREIGN KEY ("agreementId") REFERENCES "client_agreements"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_deployments" ADD CONSTRAINT "employee_deployments_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_deployment_changes" ADD CONSTRAINT "employee_deployment_changes_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES "employee_deployments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_deployment_changes" ADD CONSTRAINT "employee_deployment_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- T-897, D-270: the end is never before the start, and an ended deployment has an end date.
ALTER TABLE "employee_deployments" ADD CONSTRAINT "employee_deployments_dates_check" CHECK ("endsOn" IS NULL OR "endsOn" >= "startsOn");
ALTER TABLE "employee_deployments" ADD CONSTRAINT "employee_deployments_ended_check" CHECK ("status" <> 'ENDED' OR "endsOn" IS NOT NULL);
