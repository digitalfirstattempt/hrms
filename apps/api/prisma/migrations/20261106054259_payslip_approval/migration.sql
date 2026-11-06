-- AlterTable
ALTER TABLE "payslips" ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "approvedById" TEXT;

-- CreateTable
CREATE TABLE "payslip_approval_events" (
    "id" TEXT NOT NULL,
    "payslipId" TEXT NOT NULL,
    "byId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payslip_approval_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payslip_approval_events_payslipId_idx" ON "payslip_approval_events"("payslipId");

-- CreateIndex
CREATE INDEX "payslip_approval_events_byId_idx" ON "payslip_approval_events"("byId");

-- CreateIndex
CREATE INDEX "payslip_approval_events_createdAt_idx" ON "payslip_approval_events"("createdAt");

-- CreateIndex
CREATE INDEX "payslips_approvedById_idx" ON "payslips"("approvedById");

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_approval_events" ADD CONSTRAINT "payslip_approval_events_payslipId_fkey" FOREIGN KEY ("payslipId") REFERENCES "payslips"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_approval_events" ADD CONSTRAINT "payslip_approval_events_byId_fkey" FOREIGN KEY ("byId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
