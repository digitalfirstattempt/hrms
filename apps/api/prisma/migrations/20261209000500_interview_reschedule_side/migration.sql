-- CreateEnum
CREATE TYPE "RescheduleSide" AS ENUM ('CANDIDATE', 'CLIENT');

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'INTERVIEW_RESCHEDULE_FOLLOW_UP';

-- AlterTable
ALTER TABLE "interviews" ADD COLUMN     "rescheduleSide" "RescheduleSide";

-- AlterTable
ALTER TABLE "interview_changes" ADD COLUMN     "rescheduleSide" "RescheduleSide";
