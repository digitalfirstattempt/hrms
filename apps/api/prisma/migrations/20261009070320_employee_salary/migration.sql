-- AlterTable
ALTER TABLE "users" ADD COLUMN     "salaryPaise" INTEGER;

-- CreateTable
CREATE TABLE "salary_changes" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fromPaise" INTEGER,
    "toPaise" INTEGER,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "salary_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "salary_changes_userId_idx" ON "salary_changes"("userId");

-- CreateIndex
CREATE INDEX "salary_changes_changedById_idx" ON "salary_changes"("changedById");

-- AddForeignKey
ALTER TABLE "salary_changes" ADD CONSTRAINT "salary_changes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_changes" ADD CONSTRAINT "salary_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
