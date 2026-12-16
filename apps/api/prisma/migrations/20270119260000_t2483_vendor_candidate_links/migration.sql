-- CreateTable
CREATE TABLE "vendor_candidate_links" (
    "id" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "vendorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_candidate_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vendor_candidate_links_candidateId_createdAt_idx" ON "vendor_candidate_links"("candidateId", "createdAt");

-- CreateIndex
CREATE INDEX "vendor_candidate_links_vendorId_createdAt_idx" ON "vendor_candidate_links"("vendorId", "createdAt");

-- CreateIndex
CREATE INDEX "vendor_candidate_links_vendorUserId_idx" ON "vendor_candidate_links"("vendorUserId");

-- CreateIndex
CREATE INDEX "vendor_candidate_links_createdAt_idx" ON "vendor_candidate_links"("createdAt");

-- AddForeignKey
ALTER TABLE "vendor_candidate_links" ADD CONSTRAINT "vendor_candidate_links_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "candidates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_candidate_links" ADD CONSTRAINT "vendor_candidate_links_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_candidate_links" ADD CONSTRAINT "vendor_candidate_links_vendorUserId_fkey" FOREIGN KEY ("vendorUserId") REFERENCES "vendor_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- T-2483 (T-2154, D-22154): the vendor link log is append-only like every Audit Center log. A new table, so no existing
-- row is touched.
CREATE TRIGGER "vendor_candidate_links_append_only"
  BEFORE UPDATE OR DELETE ON "vendor_candidate_links"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();
