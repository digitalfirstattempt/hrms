-- CreateTable
CREATE TABLE "platform_seller_profiles" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "gstin" TEXT NOT NULL,
    "legalName" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "sacCode" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_seller_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "platform_seller_profiles_agencyId_key" ON "platform_seller_profiles"("agencyId");

-- CreateIndex
CREATE INDEX "platform_seller_profiles_updatedById_idx" ON "platform_seller_profiles"("updatedById");

-- AddForeignKey
ALTER TABLE "platform_seller_profiles" ADD CONSTRAINT "platform_seller_profiles_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_seller_profiles" ADD CONSTRAINT "platform_seller_profiles_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Carry over the seller details platform invoices used to read from the platform agency's company settings, so an existing
-- install keeps issuing invoices with the same seller until the operator edits it. Only a row with a legal name and address.
INSERT INTO "platform_seller_profiles" ("id", "agencyId", "gstin", "legalName", "address", "sacCode", "updatedById", "updatedAt")
SELECT gen_random_uuid()::text, cs."agencyId", cs."gstin", cs."legalName", cs."address", cs."sacCode", cs."updatedById", CURRENT_TIMESTAMP
FROM "company_settings" cs
WHERE cs."agencyId" = '00000000-0000-4000-8000-000000000001'
  AND cs."legalName" IS NOT NULL
  AND cs."address" IS NOT NULL;
