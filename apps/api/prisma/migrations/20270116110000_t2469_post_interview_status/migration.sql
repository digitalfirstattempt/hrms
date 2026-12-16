-- CreateEnum
CREATE TYPE "PostInterviewStatus" AS ENUM ('INTERVIEW_DONE', 'FIRST_ROUND_DONE', 'SECOND_ROUND_DONE', 'HR_SELECT', 'SHORTLISTED', 'SHARED_WITH_CLIENT', 'SELECTED', 'REJECTED');

-- AlterTable
ALTER TABLE "submissions" ADD COLUMN     "postInterviewStatus" "PostInterviewStatus";

-- CreateTable
CREATE TABLE "submission_post_interview_changes" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "fromStatus" "PostInterviewStatus",
    "toStatus" "PostInterviewStatus" NOT NULL,
    "changedById" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "submission_post_interview_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "submission_post_interview_changes_submissionId_idx" ON "submission_post_interview_changes"("submissionId");

-- CreateIndex
CREATE INDEX "submission_post_interview_changes_changedById_idx" ON "submission_post_interview_changes"("changedById");

-- CreateIndex
CREATE INDEX "submissions_postInterviewStatus_idx" ON "submissions"("postInterviewStatus");

-- AddForeignKey
ALTER TABLE "submission_post_interview_changes" ADD CONSTRAINT "submission_post_interview_changes_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "submissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "submission_post_interview_changes" ADD CONSTRAINT "submission_post_interview_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
