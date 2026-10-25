-- AlterTable
ALTER TABLE "payslips" ADD COLUMN     "unpaidLeaveHalfDays" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "unpaidLeavePaise" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "payslips" DROP CONSTRAINT "payslips_deductions_within_earnings";
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_unpaid_leave_valid" CHECK ("unpaidLeaveHalfDays" >= 0 AND "unpaidLeavePaise" >= 0 AND "unpaidLeavePaise" <= "grossPaise");
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_deductions_within_pay" CHECK ("deductionsPaise" >= 0 AND "deductionsPaise" <= "grossPaise" + "earningsPaise" - "unpaidLeavePaise");
