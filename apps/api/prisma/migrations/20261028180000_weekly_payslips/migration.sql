-- DropIndex
DROP INDEX "payslips_userId_month_key";

-- AlterTable
ALTER TABLE "payslips" ADD COLUMN     "weekStart" DATE;

-- CreateIndex
CREATE UNIQUE INDEX "payslips_userId_month_key" ON "payslips"("userId", "month") WHERE ("archivedAt" IS NULL AND "weekStart" IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "payslips_userId_weekStart_key" ON "payslips"("userId", "weekStart") WHERE ("archivedAt" IS NULL AND "weekStart" IS NOT NULL);


-- A weekly payslip (T-506, D-093) is for the week starting on a Monday, and its `month` is the month that Monday falls in.
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_week_start_monday" CHECK ("weekStart" IS NULL OR EXTRACT(ISODOW FROM "weekStart") = 1);
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_week_start_in_month" CHECK ("weekStart" IS NULL OR DATE_TRUNC('month', "weekStart") = "month");
