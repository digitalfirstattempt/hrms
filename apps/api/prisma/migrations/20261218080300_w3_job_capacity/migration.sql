-- AlterTable
ALTER TABLE "users" ADD COLUMN     "jobCapacity" INTEGER;

-- CreateTable
CREATE TABLE "job_capacity_changes" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fromCapacity" INTEGER,
    "toCapacity" INTEGER,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_capacity_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "job_capacity_changes_userId_createdAt_idx" ON "job_capacity_changes"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "job_capacity_changes_changedById_idx" ON "job_capacity_changes"("changedById");

-- AddForeignKey
ALTER TABLE "job_capacity_changes" ADD CONSTRAINT "job_capacity_changes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_capacity_changes" ADD CONSTRAINT "job_capacity_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
