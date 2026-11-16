-- AlterTable
ALTER TABLE "attendance_days" ADD COLUMN     "importedById" TEXT;

-- AlterTable
ALTER TABLE "payroll_cycle_policies" ADD COLUMN     "overtimeMultiplierBp" INTEGER,
ADD COLUMN     "overtimeStandardMinutes" INTEGER NOT NULL DEFAULT 480,
ADD COLUMN     "unpaidLeaveDeducts" BOOLEAN NOT NULL DEFAULT true;

-- CreateIndex
CREATE INDEX "attendance_days_importedById_idx" ON "attendance_days"("importedById");

-- AddForeignKey
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_importedById_fkey" FOREIGN KEY ("importedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- T-1911: the overtime rules stay inside their limits.
ALTER TABLE "payroll_cycle_policies" ADD CONSTRAINT "payroll_cycle_policies_overtime_multiplier_check"
  CHECK ("overtimeMultiplierBp" IS NULL OR ("overtimeMultiplierBp" BETWEEN 10000 AND 30000));
ALTER TABLE "payroll_cycle_policies" ADD CONSTRAINT "payroll_cycle_policies_overtime_standard_check"
  CHECK ("overtimeStandardMinutes" BETWEEN 60 AND 960);
