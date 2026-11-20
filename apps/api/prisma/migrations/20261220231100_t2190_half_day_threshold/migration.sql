-- T-2190 (D-22190): a scoped half-day threshold. Existing rule sets keep no value (= the agency setting).

-- AlterTable
ALTER TABLE "attendance_rule_overrides" ADD COLUMN     "halfDayThresholdMinutes" INTEGER;

-- Each value within its agency setting's limits, and a rule set names at least one value (replaces the T-2149 CHECK).
ALTER TABLE "attendance_rule_overrides" DROP CONSTRAINT "attendance_rule_overrides_values_check";
ALTER TABLE "attendance_rule_overrides" ADD CONSTRAINT "attendance_rule_overrides_values_check" CHECK (
  ("activeHoursTargetMinutes" IS NULL OR "activeHoursTargetMinutes" BETWEEN 0 AND 1440)
  AND ("lunchAllowanceMinutes" IS NULL OR "lunchAllowanceMinutes" BETWEEN 0 AND 240)
  AND ("teaAllowanceMinutes" IS NULL OR "teaAllowanceMinutes" BETWEEN 0 AND 240)
  AND ("lateGraceMinutes" IS NULL OR "lateGraceMinutes" BETWEEN 0 AND 240)
  AND ("halfDayThresholdMinutes" IS NULL OR "halfDayThresholdMinutes" BETWEEN 0 AND 1440)
  AND num_nonnulls("activeHoursTargetMinutes", "lunchAllowanceMinutes", "teaAllowanceMinutes", "lateGraceMinutes", "halfDayThresholdMinutes") > 0
);
