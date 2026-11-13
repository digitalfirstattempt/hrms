-- CreateTable
CREATE TABLE "vendor_agreement_terms" (
    "id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "body" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_agreement_terms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_agreement_acceptances" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "bodySnapshot" TEXT NOT NULL,
    "acceptedById" TEXT NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_agreement_acceptances_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "vendor_agreement_terms_version_key" ON "vendor_agreement_terms"("version");

-- CreateIndex
CREATE INDEX "vendor_agreement_terms_createdById_idx" ON "vendor_agreement_terms"("createdById");

-- CreateIndex
CREATE INDEX "vendor_agreement_acceptances_acceptedById_idx" ON "vendor_agreement_acceptances"("acceptedById");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_agreement_acceptances_vendorId_version_key" ON "vendor_agreement_acceptances"("vendorId", "version");

-- AddForeignKey
ALTER TABLE "vendor_agreement_terms" ADD CONSTRAINT "vendor_agreement_terms_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_agreement_acceptances" ADD CONSTRAINT "vendor_agreement_acceptances_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_agreement_acceptances" ADD CONSTRAINT "vendor_agreement_acceptances_acceptedById_fkey" FOREIGN KEY ("acceptedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
