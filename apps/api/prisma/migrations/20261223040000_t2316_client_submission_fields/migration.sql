-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "requiredSubmissionFields" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "client_submission_field_edits" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "fromFields" TEXT[],
    "toFields" TEXT[],
    "reason" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_submission_field_edits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_submission_field_edits_clientId_createdAt_idx" ON "client_submission_field_edits"("clientId", "createdAt");

-- CreateIndex
CREATE INDEX "client_submission_field_edits_changedById_idx" ON "client_submission_field_edits"("changedById");

-- AddForeignKey
ALTER TABLE "client_submission_field_edits" ADD CONSTRAINT "client_submission_field_edits_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_submission_field_edits" ADD CONSTRAINT "client_submission_field_edits_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Append-only like every change log (T-2154).
CREATE TRIGGER "client_submission_field_edits_append_only" BEFORE UPDATE OR DELETE ON "client_submission_field_edits" FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();
