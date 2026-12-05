-- CreateTable
CREATE TABLE "candidate_owner_changes" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "fromOwnerId" TEXT NOT NULL,
    "toOwnerId" TEXT NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "candidate_owner_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "candidate_owner_changes_agencyId_idx" ON "candidate_owner_changes"("agencyId");

-- CreateIndex
CREATE INDEX "candidate_owner_changes_candidateId_idx" ON "candidate_owner_changes"("candidateId");

-- CreateIndex
CREATE INDEX "candidate_owner_changes_fromOwnerId_idx" ON "candidate_owner_changes"("fromOwnerId");

-- CreateIndex
CREATE INDEX "candidate_owner_changes_toOwnerId_idx" ON "candidate_owner_changes"("toOwnerId");

-- CreateIndex
CREATE INDEX "candidate_owner_changes_changedById_idx" ON "candidate_owner_changes"("changedById");

-- CreateIndex
CREATE INDEX "candidate_owner_changes_createdAt_idx" ON "candidate_owner_changes"("createdAt");

-- AddForeignKey
ALTER TABLE "candidate_owner_changes" ADD CONSTRAINT "candidate_owner_changes_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_owner_changes" ADD CONSTRAINT "candidate_owner_changes_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "candidates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_owner_changes" ADD CONSTRAINT "candidate_owner_changes_fromOwnerId_fkey" FOREIGN KEY ("fromOwnerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_owner_changes" ADD CONSTRAINT "candidate_owner_changes_toOwnerId_fkey" FOREIGN KEY ("toOwnerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_owner_changes" ADD CONSTRAINT "candidate_owner_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Append-only like every audit log (T-2154): no UPDATE or DELETE outside the fa.audit_log_bypass setting.
CREATE TRIGGER "candidate_owner_changes_append_only"
  BEFORE UPDATE OR DELETE ON "candidate_owner_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();
