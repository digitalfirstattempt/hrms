-- AlterTable
ALTER TABLE "joinings" ADD COLUMN     "activeSince" DATE,
ADD COLUMN     "droppedOn" DATE;

-- T-2061, D-2190: the day a joiner is confirmed working is never before the joining date.
ALTER TABLE "joinings" ADD CONSTRAINT "joinings_active_since_check" CHECK ("activeSince" IS NULL OR "activeSince" >= "joiningDate");
