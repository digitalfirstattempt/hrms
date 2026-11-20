-- CreateTable
CREATE TABLE "company_settings_changes" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "changes" JSONB NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "company_settings_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "company_settings_changes_agencyId_createdAt_idx" ON "company_settings_changes"("agencyId", "createdAt");

-- CreateIndex
CREATE INDEX "company_settings_changes_changedById_idx" ON "company_settings_changes"("changedById");

-- CreateIndex
CREATE INDEX "company_settings_changes_createdAt_idx" ON "company_settings_changes"("createdAt");

-- AddForeignKey
ALTER TABLE "company_settings_changes" ADD CONSTRAINT "company_settings_changes_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_settings_changes" ADD CONSTRAINT "company_settings_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The company settings trail (T-2210, D-22210) is an Audit Center source and is only ever inserted, so it is append-only
-- like the other log tables (T-2154, D-22154).
CREATE TRIGGER "company_settings_changes_append_only"
  BEFORE UPDATE OR DELETE ON "company_settings_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();
