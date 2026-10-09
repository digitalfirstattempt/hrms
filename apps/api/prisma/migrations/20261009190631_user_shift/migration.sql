-- AlterTable
ALTER TABLE "users" ADD COLUMN     "shiftEndMinute" INTEGER,
ADD COLUMN     "shiftStartMinute" INTEGER;

-- T-106 (D-024): a shift is a start and an end, minutes after midnight in Asia/Kolkata.
-- Both set or both empty; each a minute of the day; a shift can't start and end at the same time.
-- NULL passes these CHECKs, so existing users without a shift are fine.
ALTER TABLE "users" ADD CONSTRAINT "users_shift_complete" CHECK (("shiftStartMinute" IS NULL) = ("shiftEndMinute" IS NULL));
ALTER TABLE "users" ADD CONSTRAINT "users_shift_start_minute_range" CHECK ("shiftStartMinute" >= 0 AND "shiftStartMinute" < 1440);
ALTER TABLE "users" ADD CONSTRAINT "users_shift_end_minute_range" CHECK ("shiftEndMinute" >= 0 AND "shiftEndMinute" < 1440);
ALTER TABLE "users" ADD CONSTRAINT "users_shift_not_empty" CHECK ("shiftStartMinute" <> "shiftEndMinute");
