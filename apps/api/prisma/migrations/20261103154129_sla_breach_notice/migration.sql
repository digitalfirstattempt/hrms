/*
  Warnings:

  - A unique constraint covering the columns `[userId,slaKey]` on the table `notifications` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'SLA_BREACHED';

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "slaKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "notifications_userId_slaKey_key" ON "notifications"("userId", "slaKey");
