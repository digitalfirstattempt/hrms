-- AlterTable
ALTER TABLE "interviews" ADD COLUMN     "interviewerName" TEXT,
ADD COLUMN     "location" TEXT,
ADD COLUMN     "notes" TEXT;

-- CreateTable
CREATE TABLE "interview_changes" (
    "id" TEXT NOT NULL,
    "interviewId" TEXT NOT NULL,
    "fromScheduledAt" TIMESTAMP(3),
    "toScheduledAt" TIMESTAMP(3) NOT NULL,
    "fromStatus" "InterviewStatus",
    "toStatus" "InterviewStatus" NOT NULL,
    "changedById" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "interview_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "joining_changes" (
    "id" TEXT NOT NULL,
    "joiningId" TEXT NOT NULL,
    "fromDate" DATE,
    "toDate" DATE NOT NULL,
    "changedById" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "joining_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "interview_changes_interviewId_idx" ON "interview_changes"("interviewId");

-- CreateIndex
CREATE INDEX "interview_changes_changedById_idx" ON "interview_changes"("changedById");

-- CreateIndex
CREATE INDEX "joining_changes_joiningId_idx" ON "joining_changes"("joiningId");

-- CreateIndex
CREATE INDEX "joining_changes_changedById_idx" ON "joining_changes"("changedById");

-- AddForeignKey
ALTER TABLE "interview_changes" ADD CONSTRAINT "interview_changes_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "interviews"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_changes" ADD CONSTRAINT "interview_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "joining_changes" ADD CONSTRAINT "joining_changes_joiningId_fkey" FOREIGN KEY ("joiningId") REFERENCES "joinings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "joining_changes" ADD CONSTRAINT "joining_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
