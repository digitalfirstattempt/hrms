-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'CANDIDATE_SELECTED';

-- AlterTable
ALTER TABLE "joinings" ADD COLUMN     "lastWorkingDay" DATE;

-- The last working day at the old employer is not after the joining date (T-1649).
ALTER TABLE "joinings" ADD CONSTRAINT "joinings_last_working_day_check" CHECK ("lastWorkingDay" IS NULL OR "lastWorkingDay" <= "joiningDate");
