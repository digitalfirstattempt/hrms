-- CreateEnum
CREATE TYPE "ShiftChangeAction" AS ENUM ('CREATED', 'UPDATED', 'ARCHIVED', 'ASSIGNED');

-- CreateTable
CREATE TABLE "shift_changes" (
    "id" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "action" "ShiftChangeAction" NOT NULL,
    "userId" TEXT,
    "fromValue" JSONB,
    "toValue" JSONB NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shift_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "shift_changes_shiftId_createdAt_idx" ON "shift_changes"("shiftId", "createdAt");

-- CreateIndex
CREATE INDEX "shift_changes_userId_createdAt_idx" ON "shift_changes"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "shift_changes_changedById_idx" ON "shift_changes"("changedById");

-- AddForeignKey
ALTER TABLE "shift_changes" ADD CONSTRAINT "shift_changes_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_changes" ADD CONSTRAINT "shift_changes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_changes" ADD CONSTRAINT "shift_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
