-- AlterTable
ALTER TABLE "requirements" ADD COLUMN     "publishedToVendors" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "requirement_vendor_publication_changes" (
    "id" TEXT NOT NULL,
    "requirementId" TEXT NOT NULL,
    "published" BOOLEAN NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "requirement_vendor_publication_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "requirement_vendor_publication_changes_requirementId_idx" ON "requirement_vendor_publication_changes"("requirementId");

-- CreateIndex
CREATE INDEX "requirement_vendor_publication_changes_changedById_idx" ON "requirement_vendor_publication_changes"("changedById");

-- CreateIndex
CREATE INDEX "requirement_vendor_publication_changes_createdAt_idx" ON "requirement_vendor_publication_changes"("createdAt");

-- AddForeignKey
ALTER TABLE "requirement_vendor_publication_changes" ADD CONSTRAINT "requirement_vendor_publication_changes_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_vendor_publication_changes" ADD CONSTRAINT "requirement_vendor_publication_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
