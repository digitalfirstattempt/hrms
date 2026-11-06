-- DropIndex
DROP INDEX "candidate_merges_loserId_key";

-- AlterTable
ALTER TABLE "candidate_merges" ADD COLUMN     "undoneAt" TIMESTAMP(3),
ADD COLUMN     "undoneById" TEXT,
ADD COLUMN     "undoneReason" TEXT;

-- CreateIndex
CREATE INDEX "candidate_merges_loserId_idx" ON "candidate_merges"("loserId");

-- CreateIndex
CREATE INDEX "candidate_merges_undoneById_idx" ON "candidate_merges"("undoneById");

-- CreateIndex
CREATE UNIQUE INDEX "candidate_merges_loserId_key" ON "candidate_merges"("loserId") WHERE ("undoneAt" IS NULL);

-- AddForeignKey
ALTER TABLE "candidate_merges" ADD CONSTRAINT "candidate_merges_undoneById_fkey" FOREIGN KEY ("undoneById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- An undone merge has when, who and why, all three; an open one has none (T-996, D-411).
ALTER TABLE "candidate_merges" ADD CONSTRAINT "candidate_merges_undone_complete" CHECK (
  ("undoneAt" IS NULL AND "undoneById" IS NULL AND "undoneReason" IS NULL)
  OR ("undoneAt" IS NOT NULL AND "undoneById" IS NOT NULL AND char_length("undoneReason") BETWEEN 1 AND 500)
);
