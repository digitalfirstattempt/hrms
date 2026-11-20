-- CreateEnum
CREATE TYPE "InterviewMode" AS ENUM ('IN_PERSON', 'VIDEO', 'PHONE');

-- AlterEnum
ALTER TYPE "InterviewDetail" ADD VALUE 'MODE';

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'JOINING_HANDOFF';

-- AlterTable
ALTER TABLE "interview_changes" ADD COLUMN     "fromMode" "InterviewMode",
ADD COLUMN     "toMode" "InterviewMode";

-- AlterTable
ALTER TABLE "interviews" ADD COLUMN     "mode" "InterviewMode",
ADD COLUMN     "timeSet" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "joinings" ADD COLUMN     "finalRemark" TEXT,
ADD COLUMN     "finalRemarkAt" TIMESTAMP(3),
ADD COLUMN     "finalRemarkById" TEXT;

-- CreateIndex
CREATE INDEX "joinings_finalRemarkById_idx" ON "joinings"("finalRemarkById");

-- AddForeignKey
ALTER TABLE "joinings" ADD CONSTRAINT "joinings_finalRemarkById_fkey" FOREIGN KEY ("finalRemarkById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- T-2157 (D-22157b): a final remark is non-blank, at most 2000 characters, and carries when it was written.
ALTER TABLE "joinings" ADD CONSTRAINT "joinings_final_remark_check" CHECK (
  ("finalRemark" IS NULL AND "finalRemarkAt" IS NULL)
  OR ("finalRemark" IS NOT NULL AND btrim("finalRemark") <> '' AND char_length("finalRemark") <= 2000
      AND "finalRemarkAt" IS NOT NULL)
);
