-- CreateEnum
CREATE TYPE "ReplacementCaseStatus" AS ENUM ('OPEN', 'FULFILLED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'REPLACEMENT_DEADLINE';

-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "replacementDeadlineDays" INTEGER;

-- CreateTable
CREATE TABLE "replacement_cases" (
    "id" TEXT NOT NULL,
    "originalJoiningId" TEXT NOT NULL,
    "replacementJoiningId" TEXT,
    "deadlineOn" DATE NOT NULL,
    "status" "ReplacementCaseStatus" NOT NULL DEFAULT 'OPEN',
    "openedById" TEXT NOT NULL,
    "closedById" TEXT,
    "closedAt" TIMESTAMP(3),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "replacement_cases_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "replacement_cases_replacementJoiningId_key" ON "replacement_cases"("replacementJoiningId");

-- CreateIndex
CREATE INDEX "replacement_cases_status_deadlineOn_idx" ON "replacement_cases"("status", "deadlineOn");

-- CreateIndex
CREATE INDEX "replacement_cases_openedById_idx" ON "replacement_cases"("openedById");

-- CreateIndex
CREATE INDEX "replacement_cases_closedById_idx" ON "replacement_cases"("closedById");

-- CreateIndex
CREATE UNIQUE INDEX "replacement_cases_originalJoiningId_key" ON "replacement_cases"("originalJoiningId") WHERE ("status" <> 'CANCELLED');

-- AddForeignKey
ALTER TABLE "replacement_cases" ADD CONSTRAINT "replacement_cases_originalJoiningId_fkey" FOREIGN KEY ("originalJoiningId") REFERENCES "joinings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "replacement_cases" ADD CONSTRAINT "replacement_cases_replacementJoiningId_fkey" FOREIGN KEY ("replacementJoiningId") REFERENCES "joinings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "replacement_cases" ADD CONSTRAINT "replacement_cases_openedById_fkey" FOREIGN KEY ("openedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "replacement_cases" ADD CONSTRAINT "replacement_cases_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
