-- T-2331 (D-22331): a scoped inactivity threshold and scoped overtime. Existing rule sets keep no value (= the agency setting
-- or the payroll policy).

-- AlterTable
ALTER TABLE "attendance_rule_overrides" ADD COLUMN     "idleMinutes" INTEGER,
ADD COLUMN     "overtimeStandardMinutes" INTEGER,
ADD COLUMN     "overtimeMultiplierBp" INTEGER;

-- Each value within its limits, and a rule set names at least one value (replaces the T-2190 CHECK).
ALTER TABLE "attendance_rule_overrides" DROP CONSTRAINT "attendance_rule_overrides_values_check";
ALTER TABLE "attendance_rule_overrides" ADD CONSTRAINT "attendance_rule_overrides_values_check" CHECK (
  ("activeHoursTargetMinutes" IS NULL OR "activeHoursTargetMinutes" BETWEEN 0 AND 1440)
  AND ("lunchAllowanceMinutes" IS NULL OR "lunchAllowanceMinutes" BETWEEN 0 AND 240)
  AND ("teaAllowanceMinutes" IS NULL OR "teaAllowanceMinutes" BETWEEN 0 AND 240)
  AND ("lateGraceMinutes" IS NULL OR "lateGraceMinutes" BETWEEN 0 AND 240)
  AND ("halfDayThresholdMinutes" IS NULL OR "halfDayThresholdMinutes" BETWEEN 0 AND 1440)
  AND ("idleMinutes" IS NULL OR "idleMinutes" BETWEEN 1 AND 120)
  AND ("overtimeStandardMinutes" IS NULL OR "overtimeStandardMinutes" BETWEEN 60 AND 960)
  AND ("overtimeMultiplierBp" IS NULL OR "overtimeMultiplierBp" BETWEEN 10000 AND 30000)
  AND num_nonnulls("activeHoursTargetMinutes", "lunchAllowanceMinutes", "teaAllowanceMinutes", "lateGraceMinutes", "halfDayThresholdMinutes", "idleMinutes", "overtimeStandardMinutes", "overtimeMultiplierBp") > 0
);
