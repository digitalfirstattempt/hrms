-- CreateEnum
CREATE TYPE "RecordScope" AS ENUM ('OWN', 'TEAM', 'BRANCH', 'AGENCY');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "branch" TEXT,
ADD COLUMN     "recordScope" "RecordScope";

-- CreateTable
CREATE TABLE "record_scope_changes" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fromScope" "RecordScope",
    "toScope" "RecordScope",
    "fromBranch" TEXT,
    "toBranch" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "record_scope_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "record_scope_changes_userId_createdAt_idx" ON "record_scope_changes"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "record_scope_changes_changedById_idx" ON "record_scope_changes"("changedById");

-- AddForeignKey
ALTER TABLE "record_scope_changes" ADD CONSTRAINT "record_scope_changes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "record_scope_changes" ADD CONSTRAINT "record_scope_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The branch is never blank, and BRANCH needs a branch to match (T-865, D-591).
ALTER TABLE "users" ADD CONSTRAINT "users_branch_not_blank" CHECK ("branch" IS NULL OR (btrim("branch") <> '' AND char_length("branch") <= 80));
ALTER TABLE "users" ADD CONSTRAINT "users_record_scope_branch" CHECK ("recordScope" IS DISTINCT FROM 'BRANCH' OR "branch" IS NOT NULL);
