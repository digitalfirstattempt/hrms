-- CreateEnum
CREATE TYPE "VendorBroadcastKind" AS ENUM ('NEW_JOB', 'JOB_UPDATED', 'JOB_CLOSED');

-- CreateTable
CREATE TABLE "vendor_broadcasts" (
    "id" TEXT NOT NULL,
    "requirementId" TEXT NOT NULL,
    "kind" "VendorBroadcastKind" NOT NULL,
    "jobTitle" TEXT NOT NULL,
    "message" TEXT,
    "sentById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_broadcasts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_broadcast_recipients" (
    "id" TEXT NOT NULL,
    "broadcastId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "seenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_broadcast_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vendor_broadcasts_requirementId_idx" ON "vendor_broadcasts"("requirementId");

-- CreateIndex
CREATE INDEX "vendor_broadcasts_sentById_idx" ON "vendor_broadcasts"("sentById");

-- CreateIndex
CREATE INDEX "vendor_broadcasts_createdAt_idx" ON "vendor_broadcasts"("createdAt");

-- CreateIndex
CREATE INDEX "vendor_broadcast_recipients_vendorId_createdAt_idx" ON "vendor_broadcast_recipients"("vendorId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_broadcast_recipients_broadcastId_vendorId_key" ON "vendor_broadcast_recipients"("broadcastId", "vendorId");

-- AddForeignKey
ALTER TABLE "vendor_broadcasts" ADD CONSTRAINT "vendor_broadcasts_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_broadcasts" ADD CONSTRAINT "vendor_broadcasts_sentById_fkey" FOREIGN KEY ("sentById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_broadcast_recipients" ADD CONSTRAINT "vendor_broadcast_recipients_broadcastId_fkey" FOREIGN KEY ("broadcastId") REFERENCES "vendor_broadcasts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_broadcast_recipients" ADD CONSTRAINT "vendor_broadcast_recipients_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A broadcast's message is at most 1000 characters (T-890, D-300); the API checks the same bound.
ALTER TABLE "vendor_broadcasts" ADD CONSTRAINT "vendor_broadcasts_message_length" CHECK ("message" IS NULL OR char_length("message") <= 1000);
