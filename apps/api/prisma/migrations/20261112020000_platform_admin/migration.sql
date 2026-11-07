-- AlterTable
ALTER TABLE "users" ADD COLUMN     "platformAdmin" BOOLEAN NOT NULL DEFAULT false;

-- Only a person of the platform agency can be a platform admin (T-1510, D-770).
ALTER TABLE "users" ADD CONSTRAINT "users_platform_admin_agency_chk" CHECK ("platformAdmin" = false OR "agencyId" = '00000000-0000-4000-8000-000000000001');

-- The Owners of the platform agency who run the product today stay platform admins.
UPDATE "users" SET "platformAdmin" = true WHERE "agencyId" = '00000000-0000-4000-8000-000000000001' AND "role" = 'BOSS' AND "archivedAt" IS NULL;

-- CreateTable
CREATE TABLE "platform_admin_changes" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "actorId" TEXT,
    "granted" BOOLEAN NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_admin_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "platform_admin_changes_userId_createdAt_idx" ON "platform_admin_changes"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "platform_admin_changes" ADD CONSTRAINT "platform_admin_changes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_admin_changes" ADD CONSTRAINT "platform_admin_changes_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
