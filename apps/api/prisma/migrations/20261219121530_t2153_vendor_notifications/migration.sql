-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationKind" ADD VALUE 'VENDOR_CORRECTION_ASKED';
ALTER TYPE "NotificationKind" ADD VALUE 'VENDOR_APPROVED';
ALTER TYPE "NotificationKind" ADD VALUE 'VENDOR_REJECTED';

-- AlterTable
ALTER TABLE "notification_emails" ADD COLUMN     "vendorUserId" TEXT,
ALTER COLUMN "userId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "vendor_notifications" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "kind" "NotificationKind" NOT NULL,
    "documentKey" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),
    "hidden" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vendor_notifications_vendorId_readAt_createdAt_idx" ON "vendor_notifications"("vendorId", "readAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_notifications_vendorId_kind_documentKey_key" ON "vendor_notifications"("vendorId", "kind", "documentKey");

-- CreateIndex
CREATE INDEX "notification_emails_vendorUserId_idx" ON "notification_emails"("vendorUserId");

-- AddForeignKey
ALTER TABLE "vendor_notifications" ADD CONSTRAINT "vendor_notifications_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_emails" ADD CONSTRAINT "notification_emails_vendorUserId_fkey" FOREIGN KEY ("vendorUserId") REFERENCES "vendor_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A notification email goes to exactly one person: a staff member or a vendor main login (T-2153, D-22153).
ALTER TABLE "notification_emails" ADD CONSTRAINT "notification_emails_one_recipient" CHECK (num_nonnulls("userId", "vendorUserId") = 1);
