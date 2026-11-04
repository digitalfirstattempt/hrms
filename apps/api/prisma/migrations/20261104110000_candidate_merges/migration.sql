-- CreateTable
CREATE TABLE "candidate_merges" (
    "id" TEXT NOT NULL,
    "survivorId" TEXT NOT NULL,
    "loserId" TEXT NOT NULL,
    "mergedById" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "moved" JSONB NOT NULL,
    "adoptedVendorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "candidate_merges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "candidate_merges_loserId_key" ON "candidate_merges"("loserId");

-- CreateIndex
CREATE INDEX "candidate_merges_survivorId_idx" ON "candidate_merges"("survivorId");

-- CreateIndex
CREATE INDEX "candidate_merges_mergedById_idx" ON "candidate_merges"("mergedById");

-- CreateIndex
CREATE INDEX "candidate_merges_createdAt_idx" ON "candidate_merges"("createdAt");

-- AddForeignKey
ALTER TABLE "candidate_merges" ADD CONSTRAINT "candidate_merges_survivorId_fkey" FOREIGN KEY ("survivorId") REFERENCES "candidates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_merges" ADD CONSTRAINT "candidate_merges_loserId_fkey" FOREIGN KEY ("loserId") REFERENCES "candidates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_merges" ADD CONSTRAINT "candidate_merges_mergedById_fkey" FOREIGN KEY ("mergedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A record is never merged into itself, and the reason is 1 to 500 characters (T-841, D-291).
ALTER TABLE "candidate_merges" ADD CONSTRAINT "candidate_merges_distinct" CHECK ("survivorId" <> "loserId");
ALTER TABLE "candidate_merges" ADD CONSTRAINT "candidate_merges_reason_length" CHECK (char_length("reason") BETWEEN 1 AND 500);
