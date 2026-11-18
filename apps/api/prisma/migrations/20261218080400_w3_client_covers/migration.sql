-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationKind" ADD VALUE 'REQUIREMENT_COVER';
ALTER TYPE "NotificationKind" ADD VALUE 'CLIENT_COVER';

-- CreateTable
CREATE TABLE "client_covers" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "fromUserId" TEXT NOT NULL,
    "toUserId" TEXT NOT NULL,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE NOT NULL,
    "status" "RequirementCoverStatus" NOT NULL DEFAULT 'PENDING',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_covers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_covers_clientId_idx" ON "client_covers"("clientId");

-- CreateIndex
CREATE INDEX "client_covers_fromUserId_idx" ON "client_covers"("fromUserId");

-- CreateIndex
CREATE INDEX "client_covers_toUserId_idx" ON "client_covers"("toUserId");

-- CreateIndex
CREATE INDEX "client_covers_createdById_idx" ON "client_covers"("createdById");

-- CreateIndex
CREATE INDEX "client_covers_status_startsOn_idx" ON "client_covers"("status", "startsOn");

-- CreateIndex
CREATE INDEX "client_covers_status_endsOn_idx" ON "client_covers"("status", "endsOn");

-- AddForeignKey
ALTER TABLE "client_covers" ADD CONSTRAINT "client_covers_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_covers" ADD CONSTRAINT "client_covers_fromUserId_fkey" FOREIGN KEY ("fromUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_covers" ADD CONSTRAINT "client_covers_toUserId_fkey" FOREIGN KEY ("toUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_covers" ADD CONSTRAINT "client_covers_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
