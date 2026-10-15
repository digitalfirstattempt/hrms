-- CreateTable
CREATE TABLE "vendor_requirements" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "requirementId" TEXT NOT NULL,
    "assignedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_requirements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vendor_requirements_requirementId_idx" ON "vendor_requirements"("requirementId");

-- CreateIndex
CREATE INDEX "vendor_requirements_assignedById_idx" ON "vendor_requirements"("assignedById");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_requirements_vendorId_requirementId_key" ON "vendor_requirements"("vendorId", "requirementId");

-- AddForeignKey
ALTER TABLE "vendor_requirements" ADD CONSTRAINT "vendor_requirements_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_requirements" ADD CONSTRAINT "vendor_requirements_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_requirements" ADD CONSTRAINT "vendor_requirements_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
