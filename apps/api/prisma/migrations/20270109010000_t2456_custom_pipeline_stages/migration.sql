-- CreateEnum
CREATE TYPE "PipelineCustomStageChangeAction" AS ENUM ('CREATED', 'RENAMED', 'REORDERED', 'ARCHIVED');

-- AlterTable
ALTER TABLE "submission_stage_changes" ADD COLUMN     "fromCustomStageId" TEXT,
ADD COLUMN     "toCustomStageId" TEXT;

-- AlterTable
ALTER TABLE "submissions" ADD COLUMN     "customStageId" TEXT;

-- CreateTable
CREATE TABLE "pipeline_custom_stages" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "kind" "Stage" NOT NULL,
    "label" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pipeline_custom_stages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pipeline_custom_stage_changes" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "customStageId" TEXT NOT NULL,
    "changedById" TEXT NOT NULL,
    "action" "PipelineCustomStageChangeAction" NOT NULL,
    "fromSnapshot" JSONB,
    "toSnapshot" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pipeline_custom_stage_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pipeline_custom_stages_agencyId_kind_position_idx" ON "pipeline_custom_stages"("agencyId", "kind", "position");

-- CreateIndex
CREATE INDEX "pipeline_custom_stages_createdById_idx" ON "pipeline_custom_stages"("createdById");

-- CreateIndex
CREATE INDEX "pipeline_custom_stages_updatedById_idx" ON "pipeline_custom_stages"("updatedById");

-- CreateIndex
CREATE UNIQUE INDEX "pipeline_custom_stages_agencyId_kind_label_key" ON "pipeline_custom_stages"("agencyId", "kind", "label") WHERE ("archivedAt" IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "pipeline_custom_stages_id_kind_key" ON "pipeline_custom_stages"("id", "kind");

-- CreateIndex
CREATE INDEX "pipeline_custom_stage_changes_agencyId_createdAt_idx" ON "pipeline_custom_stage_changes"("agencyId", "createdAt");

-- CreateIndex
CREATE INDEX "pipeline_custom_stage_changes_customStageId_idx" ON "pipeline_custom_stage_changes"("customStageId");

-- CreateIndex
CREATE INDEX "pipeline_custom_stage_changes_changedById_idx" ON "pipeline_custom_stage_changes"("changedById");

-- CreateIndex
CREATE INDEX "submission_stage_changes_fromCustomStageId_idx" ON "submission_stage_changes"("fromCustomStageId");

-- CreateIndex
CREATE INDEX "submission_stage_changes_toCustomStageId_idx" ON "submission_stage_changes"("toCustomStageId");

-- CreateIndex
CREATE INDEX "submissions_customStageId_stage_idx" ON "submissions"("customStageId", "stage");

-- AddForeignKey
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_customStageId_stage_fkey" FOREIGN KEY ("customStageId", "stage") REFERENCES "pipeline_custom_stages"("id", "kind") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "submission_stage_changes" ADD CONSTRAINT "submission_stage_changes_fromCustomStageId_fkey" FOREIGN KEY ("fromCustomStageId") REFERENCES "pipeline_custom_stages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "submission_stage_changes" ADD CONSTRAINT "submission_stage_changes_toCustomStageId_fkey" FOREIGN KEY ("toCustomStageId") REFERENCES "pipeline_custom_stages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pipeline_custom_stages" ADD CONSTRAINT "pipeline_custom_stages_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pipeline_custom_stages" ADD CONSTRAINT "pipeline_custom_stages_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pipeline_custom_stages" ADD CONSTRAINT "pipeline_custom_stages_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pipeline_custom_stage_changes" ADD CONSTRAINT "pipeline_custom_stage_changes_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pipeline_custom_stage_changes" ADD CONSTRAINT "pipeline_custom_stage_changes_customStageId_fkey" FOREIGN KEY ("customStageId") REFERENCES "pipeline_custom_stages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pipeline_custom_stage_changes" ADD CONSTRAINT "pipeline_custom_stage_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The custom stage trail (T-2456, D-22456) is an Audit Center source and is only ever inserted, so it is append-only
-- like the other log tables (T-2154, D-22154).
CREATE TRIGGER "pipeline_custom_stage_changes_append_only"
  BEFORE UPDATE OR DELETE ON "pipeline_custom_stage_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();
