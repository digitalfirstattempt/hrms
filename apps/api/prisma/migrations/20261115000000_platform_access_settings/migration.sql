-- CreateTable
CREATE TABLE "platform_access_settings" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "graceDays" INTEGER NOT NULL,
    "restrictedDays" INTEGER NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_access_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "platform_access_settings_agencyId_key" ON "platform_access_settings"("agencyId");

-- CreateIndex
CREATE INDEX "platform_access_settings_updatedById_idx" ON "platform_access_settings"("updatedById");

-- AddForeignKey
ALTER TABLE "platform_access_settings" ADD CONSTRAINT "platform_access_settings_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_access_settings" ADD CONSTRAINT "platform_access_settings_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
