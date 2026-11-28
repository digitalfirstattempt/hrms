-- CreateEnum
CREATE TYPE "CustomFieldChangeAction" AS ENUM ('CREATED', 'UPDATED', 'ARCHIVED', 'RESTORED', 'REORDERED');

-- CreateTable
CREATE TABLE "custom_field_changes" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "entity" "CustomFieldEntity" NOT NULL,
    "fieldId" TEXT NOT NULL,
    "changedById" TEXT NOT NULL,
    "action" "CustomFieldChangeAction" NOT NULL,
    "fromDefinition" JSONB,
    "toDefinition" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "custom_field_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "candidate_custom_value_changes" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "fieldIds" TEXT[],
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "candidate_custom_value_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "custom_field_changes_agencyId_createdAt_idx" ON "custom_field_changes"("agencyId", "createdAt");

-- CreateIndex
CREATE INDEX "custom_field_changes_fieldId_idx" ON "custom_field_changes"("fieldId");

-- CreateIndex
CREATE INDEX "custom_field_changes_changedById_idx" ON "custom_field_changes"("changedById");

-- CreateIndex
CREATE INDEX "candidate_custom_value_changes_agencyId_createdAt_idx" ON "candidate_custom_value_changes"("agencyId", "createdAt");

-- CreateIndex
CREATE INDEX "candidate_custom_value_changes_candidateId_idx" ON "candidate_custom_value_changes"("candidateId");

-- CreateIndex
CREATE INDEX "candidate_custom_value_changes_changedById_idx" ON "candidate_custom_value_changes"("changedById");

-- AddForeignKey
ALTER TABLE "custom_field_changes" ADD CONSTRAINT "custom_field_changes_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_field_changes" ADD CONSTRAINT "custom_field_changes_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "custom_fields"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_field_changes" ADD CONSTRAINT "custom_field_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_custom_value_changes" ADD CONSTRAINT "candidate_custom_value_changes_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_custom_value_changes" ADD CONSTRAINT "candidate_custom_value_changes_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "candidates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_custom_value_changes" ADD CONSTRAINT "candidate_custom_value_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Both trails (T-2420, D-22407) are Audit Center sources and are only ever inserted, so they are append-only like the
-- other log tables (T-2154, D-22154).
CREATE TRIGGER "custom_field_changes_append_only"
  BEFORE UPDATE OR DELETE ON "custom_field_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "candidate_custom_value_changes_append_only"
  BEFORE UPDATE OR DELETE ON "candidate_custom_value_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();
