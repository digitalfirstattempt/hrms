-- AlterTable
ALTER TABLE "candidate_notes" ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "archivedById" TEXT;

-- CreateIndex
CREATE INDEX "candidate_notes_archivedById_idx" ON "candidate_notes"("archivedById");

-- AddForeignKey
ALTER TABLE "candidate_notes" ADD CONSTRAINT "candidate_notes_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A note is archived by someone, at some time: both columns set together or both null.
ALTER TABLE "candidate_notes" ADD CONSTRAINT "candidate_notes_archived_complete" CHECK (("archivedAt" IS NULL) = ("archivedById" IS NULL));
