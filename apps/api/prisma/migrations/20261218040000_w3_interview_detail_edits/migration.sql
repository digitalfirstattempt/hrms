-- CreateEnum
CREATE TYPE "InterviewDetail" AS ENUM ('LOCATION', 'INTERVIEWER', 'NOTES');

-- AlterTable
ALTER TABLE "interview_changes" ADD COLUMN     "changedDetails" "InterviewDetail"[] DEFAULT ARRAY[]::"InterviewDetail"[],
ADD COLUMN     "fromInterviewerName" TEXT,
ADD COLUMN     "fromLocation" TEXT,
ADD COLUMN     "fromNotes" TEXT,
ADD COLUMN     "toInterviewerName" TEXT,
ADD COLUMN     "toLocation" TEXT,
ADD COLUMN     "toNotes" TEXT;
