-- CreateEnum
CREATE TYPE "BreakCategory" AS ENUM ('BREAK', 'LUNCH', 'TEA');

-- CreateEnum
CREATE TYPE "ShortfallStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- AlterTable
ALTER TABLE "attendance_breaks" ADD COLUMN     "category" "BreakCategory" NOT NULL DEFAULT 'BREAK';

-- CreateTable
CREATE TABLE "attendance_shortfalls" (
    "id" TEXT NOT NULL,
    "attendanceDayId" TEXT NOT NULL,
    "shortMinutes" INTEGER NOT NULL,
    "targetMinutes" INTEGER NOT NULL,
    "status" "ShortfallStatus" NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_shortfalls_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "attendance_shortfalls_attendanceDayId_key" ON "attendance_shortfalls"("attendanceDayId");

-- CreateIndex
CREATE INDEX "attendance_shortfalls_status_createdAt_idx" ON "attendance_shortfalls"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "attendance_shortfalls" ADD CONSTRAINT "attendance_shortfalls_attendanceDayId_fkey" FOREIGN KEY ("attendanceDayId") REFERENCES "attendance_days"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_shortfalls" ADD CONSTRAINT "attendance_shortfalls_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
