-- AlterTable
ALTER TABLE "vendors" ADD COLUMN     "alternatePhone" TEXT,
ADD COLUMN     "basePin" TEXT,
ADD COLUMN     "baseState" TEXT,
ADD COLUMN     "registeredAddress" TEXT,
ADD COLUMN     "registrationLinkId" TEXT;

-- CreateTable
CREATE TABLE "vendor_working_locations" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_working_locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_registration_links" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "label" TEXT,
    "ownerId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_registration_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "vendor_working_locations_vendorId_city_state_key" ON "vendor_working_locations"("vendorId", "city", "state");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_registration_links_tokenHash_key" ON "vendor_registration_links"("tokenHash");

-- CreateIndex
CREATE INDEX "vendor_registration_links_agencyId_createdAt_idx" ON "vendor_registration_links"("agencyId", "createdAt");

-- CreateIndex
CREATE INDEX "vendor_registration_links_ownerId_idx" ON "vendor_registration_links"("ownerId");

-- CreateIndex
CREATE INDEX "vendor_registration_links_createdById_idx" ON "vendor_registration_links"("createdById");

-- CreateIndex
CREATE INDEX "vendors_registrationLinkId_idx" ON "vendors"("registrationLinkId");

-- AddForeignKey
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_registrationLinkId_fkey" FOREIGN KEY ("registrationLinkId") REFERENCES "vendor_registration_links"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_working_locations" ADD CONSTRAINT "vendor_working_locations_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_registration_links" ADD CONSTRAINT "vendor_registration_links_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_registration_links" ADD CONSTRAINT "vendor_registration_links_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_registration_links" ADD CONSTRAINT "vendor_registration_links_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
