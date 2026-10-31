-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'INTERVIEW_REMINDER';

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "interviewId" TEXT;

-- CreateIndex
CREATE INDEX "notifications_interviewId_idx" ON "notifications"("interviewId");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_userId_interviewId_kind_key" ON "notifications"("userId", "interviewId", "kind");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "interviews"("id") ON DELETE SET NULL ON UPDATE CASCADE;

