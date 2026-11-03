-- CreateEnum
CREATE TYPE "ClientServiceType" AS ENUM ('RECRUITMENT', 'PAYROLL_STAFFING', 'BOTH');

-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "serviceType" "ClientServiceType" NOT NULL DEFAULT 'RECRUITMENT';

-- CreateIndex
CREATE INDEX "clients_serviceType_idx" ON "clients"("serviceType");
