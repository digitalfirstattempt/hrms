-- DropForeignKey
ALTER TABLE "incentives" DROP CONSTRAINT "incentives_joiningId_fkey";

-- DropForeignKey
ALTER TABLE "payslip_earnings" DROP CONSTRAINT "payslip_earnings_componentId_fkey";

-- AddForeignKey
ALTER TABLE "payslip_earnings" ADD CONSTRAINT "payslip_earnings_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "earning_components"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incentives" ADD CONSTRAINT "incentives_joiningId_fkey" FOREIGN KEY ("joiningId") REFERENCES "joinings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
