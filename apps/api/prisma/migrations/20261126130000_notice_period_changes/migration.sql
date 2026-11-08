-- CreateTable
CREATE TABLE "notice_period_changes" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fromDays" INTEGER,
    "toDays" INTEGER,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notice_period_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notice_period_changes_userId_idx" ON "notice_period_changes"("userId");

-- CreateIndex
CREATE INDEX "notice_period_changes_changedById_idx" ON "notice_period_changes"("changedById");

-- CreateIndex
CREATE INDEX "notice_period_changes_createdAt_idx" ON "notice_period_changes"("createdAt");

-- AddForeignKey
ALTER TABLE "notice_period_changes" ADD CONSTRAINT "notice_period_changes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notice_period_changes" ADD CONSTRAINT "notice_period_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
