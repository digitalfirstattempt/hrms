-- CreateEnum
CREATE TYPE "InterviewResult" AS ENUM ('SELECTED', 'REJECTED', 'NOT_INTERESTED', 'HOLD');

-- AlterTable
ALTER TABLE "interview_changes" ADD COLUMN     "result" "InterviewResult";

-- AlterTable
ALTER TABLE "interviews" ADD COLUMN     "result" "InterviewResult";

-- A result goes only with a completed interview (D-2282).
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_result_completed_check" CHECK ("result" IS NULL OR "status" = 'COMPLETED');
