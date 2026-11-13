-- CreateTable
CREATE TABLE "submission_stage_change_note_edits" (
    "id" TEXT NOT NULL,
    "stageChangeId" TEXT NOT NULL,
    "previousNote" TEXT,
    "newNote" TEXT,
    "reason" TEXT NOT NULL,
    "editedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "submission_stage_change_note_edits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "submission_stage_change_note_edits_stageChangeId_createdAt_idx" ON "submission_stage_change_note_edits"("stageChangeId", "createdAt");

-- CreateIndex
CREATE INDEX "submission_stage_change_note_edits_editedById_idx" ON "submission_stage_change_note_edits"("editedById");

-- AddForeignKey
ALTER TABLE "submission_stage_change_note_edits" ADD CONSTRAINT "submission_stage_change_note_edits_stageChangeId_fkey" FOREIGN KEY ("stageChangeId") REFERENCES "submission_stage_changes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "submission_stage_change_note_edits" ADD CONSTRAINT "submission_stage_change_note_edits_editedById_fkey" FOREIGN KEY ("editedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
