-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'VENDOR_COVER';

-- CreateTable
CREATE TABLE "vendor_covers" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "fromUserId" TEXT NOT NULL,
    "toUserId" TEXT NOT NULL,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE NOT NULL,
    "status" "RequirementCoverStatus" NOT NULL DEFAULT 'PENDING',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_covers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vendor_covers_vendorId_idx" ON "vendor_covers"("vendorId");

-- CreateIndex
CREATE INDEX "vendor_covers_fromUserId_idx" ON "vendor_covers"("fromUserId");

-- CreateIndex
CREATE INDEX "vendor_covers_toUserId_idx" ON "vendor_covers"("toUserId");

-- CreateIndex
CREATE INDEX "vendor_covers_createdById_idx" ON "vendor_covers"("createdById");

-- CreateIndex
CREATE INDEX "vendor_covers_status_startsOn_idx" ON "vendor_covers"("status", "startsOn");

-- CreateIndex
CREATE INDEX "vendor_covers_status_endsOn_idx" ON "vendor_covers"("status", "endsOn");

-- AddForeignKey
ALTER TABLE "vendor_covers" ADD CONSTRAINT "vendor_covers_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_covers" ADD CONSTRAINT "vendor_covers_fromUserId_fkey" FOREIGN KEY ("fromUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_covers" ADD CONSTRAINT "vendor_covers_toUserId_fkey" FOREIGN KEY ("toUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_covers" ADD CONSTRAINT "vendor_covers_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One live cover per vendor: the DB backstop of the 409 (T-2315, D-22315).
CREATE UNIQUE INDEX "vendor_covers_vendorId_live_key" ON "vendor_covers"("vendorId") WHERE "status" IN ('PENDING', 'ACTIVE');

-- A cover ends on or after the day it starts.
ALTER TABLE "vendor_covers" ADD CONSTRAINT "vendor_covers_dates_check" CHECK ("endsOn" >= "startsOn");
