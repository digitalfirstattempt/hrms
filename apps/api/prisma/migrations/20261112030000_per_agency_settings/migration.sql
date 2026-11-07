-- DropIndex
DROP INDEX "app_settings_key_key";

-- DropIndex (written in SQL only, T-419: one leave type name platform-wide, case-insensitive)
DROP INDEX "leave_types_name_lower_key";

-- DropIndex
DROP INDEX "candidate_fields_label_key";

-- DropIndex
DROP INDEX "company_settings_singleton_key";

-- DropIndex
DROP INDEX "deduction_components_name_key";

-- DropIndex
DROP INDEX "earning_components_name_key";

-- DropIndex
DROP INDEX "employer_contribution_components_name_effectiveFrom_key";

-- DropIndex
DROP INDEX "holidays_date_key";

-- DropIndex
DROP INDEX "invoice_notes_financialYear_kind_seq_key";

-- DropIndex
DROP INDEX "invoice_notes_number_key";

-- DropIndex
DROP INDEX "invoices_financialYear_seq_key";

-- DropIndex
DROP INDEX "invoices_number_key";

-- DropIndex
DROP INDEX "leave_policy_singleton_key";

-- DropIndex
DROP INDEX "permission_overrides_role_key";

-- DropIndex
DROP INDEX "rejection_reasons_label_key";

-- DropIndex
DROP INDEX "retention_policies_dataClass_key";

-- AlterTable
ALTER TABLE "app_settings" ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

-- AlterTable
ALTER TABLE "candidate_fields" ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

-- AlterTable
ALTER TABLE "company_settings" ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

-- AlterTable
ALTER TABLE "data_backups" ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

-- AlterTable
ALTER TABLE "deduction_components" ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

-- AlterTable
ALTER TABLE "earning_components" ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

-- AlterTable
ALTER TABLE "employer_contribution_components" ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

-- AlterTable
ALTER TABLE "holidays" ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

-- AlterTable
ALTER TABLE "incentive_rules" ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

-- AlterTable
ALTER TABLE "invoice_note_series" DROP CONSTRAINT "invoice_note_series_pkey",
ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
ADD CONSTRAINT "invoice_note_series_pkey" PRIMARY KEY ("agencyId", "financialYear", "kind");

-- AlterTable
ALTER TABLE "invoice_notes" ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

-- AlterTable
ALTER TABLE "invoice_series" DROP CONSTRAINT "invoice_series_pkey",
ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
ADD CONSTRAINT "invoice_series_pkey" PRIMARY KEY ("agencyId", "financialYear");

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

-- AlterTable
ALTER TABLE "leave_policy" ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

-- AlterTable
ALTER TABLE "leave_types" ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

-- AlterTable
ALTER TABLE "permission_overrides" ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

-- AlterTable
ALTER TABLE "pipeline_stage_rules" DROP CONSTRAINT "pipeline_stage_rules_pkey",
ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
ADD CONSTRAINT "pipeline_stage_rules_pkey" PRIMARY KEY ("agencyId", "stage");

-- AlterTable
ALTER TABLE "rejection_reasons" ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

-- AlterTable
ALTER TABLE "retention_policies" ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

-- AlterTable
ALTER TABLE "retention_runs" ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

-- AlterTable
ALTER TABLE "scheduled_reports" ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

-- Backfill: invoices and credit/debit notes belong to the agency of their client, every setting row to the
-- bootstrap agency (the column default above). Existing rows were unique platform-wide, so no pair can collide per agency.
UPDATE "invoices" i SET "agencyId" = c."agencyId" FROM "clients" c WHERE c."id" = i."clientId";
UPDATE "invoice_notes" n SET "agencyId" = i."agencyId" FROM "invoices" i WHERE i."id" = n."invoiceId";

-- A non-bootstrap agency that already raised invoices from the shared series keeps counting from its own last number.
INSERT INTO "invoice_series" ("agencyId", "financialYear", "lastSeq", "updatedAt")
SELECT i."agencyId", i."financialYear", MAX(i."seq"), now() FROM "invoices" i
WHERE i."agencyId" <> '00000000-0000-4000-8000-000000000001' GROUP BY i."agencyId", i."financialYear"
ON CONFLICT DO NOTHING;
INSERT INTO "invoice_note_series" ("agencyId", "financialYear", "kind", "lastSeq", "updatedAt")
SELECT n."agencyId", n."financialYear", n."kind", MAX(n."seq"), now() FROM "invoice_notes" n
WHERE n."agencyId" <> '00000000-0000-4000-8000-000000000001' GROUP BY n."agencyId", n."financialYear", n."kind"
ON CONFLICT DO NOTHING;

-- CreateIndex
CREATE INDEX "app_settings_agencyId_idx" ON "app_settings"("agencyId");

-- CreateIndex
CREATE UNIQUE INDEX "app_settings_agencyId_key_key" ON "app_settings"("agencyId", "key");

-- CreateIndex
CREATE INDEX "candidate_fields_agencyId_idx" ON "candidate_fields"("agencyId");

-- CreateIndex
CREATE UNIQUE INDEX "candidate_fields_agencyId_label_key" ON "candidate_fields"("agencyId", "label") WHERE ("archivedAt" IS NULL);

-- CreateIndex
CREATE INDEX "company_settings_agencyId_idx" ON "company_settings"("agencyId");

-- CreateIndex
CREATE UNIQUE INDEX "company_settings_agencyId_singleton_key" ON "company_settings"("agencyId", "singleton");

-- CreateIndex
CREATE INDEX "data_backups_agencyId_idx" ON "data_backups"("agencyId");

-- CreateIndex
CREATE INDEX "deduction_components_agencyId_idx" ON "deduction_components"("agencyId");

-- CreateIndex
CREATE UNIQUE INDEX "deduction_components_agencyId_name_key" ON "deduction_components"("agencyId", "name") WHERE ("archivedAt" IS NULL);

-- CreateIndex
CREATE INDEX "earning_components_agencyId_idx" ON "earning_components"("agencyId");

-- CreateIndex
CREATE UNIQUE INDEX "earning_components_agencyId_name_key" ON "earning_components"("agencyId", "name") WHERE ("archivedAt" IS NULL);

-- CreateIndex
CREATE INDEX "employer_contribution_components_agencyId_idx" ON "employer_contribution_components"("agencyId");

-- CreateIndex
CREATE UNIQUE INDEX "employer_contribution_components_agencyId_name_effectiveFro_key" ON "employer_contribution_components"("agencyId", "name", "effectiveFrom") WHERE ("archivedAt" IS NULL);

-- CreateIndex
CREATE INDEX "holidays_agencyId_idx" ON "holidays"("agencyId");

-- CreateIndex
CREATE UNIQUE INDEX "holidays_agencyId_date_key" ON "holidays"("agencyId", "date");

-- CreateIndex
CREATE INDEX "incentive_rules_agencyId_idx" ON "incentive_rules"("agencyId");

-- CreateIndex
CREATE INDEX "invoice_note_series_agencyId_idx" ON "invoice_note_series"("agencyId");

-- CreateIndex
CREATE INDEX "invoice_notes_agencyId_idx" ON "invoice_notes"("agencyId");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_notes_agencyId_financialYear_kind_seq_key" ON "invoice_notes"("agencyId", "financialYear", "kind", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_notes_agencyId_number_key" ON "invoice_notes"("agencyId", "number");

-- CreateIndex
CREATE INDEX "invoice_series_agencyId_idx" ON "invoice_series"("agencyId");

-- CreateIndex
CREATE INDEX "invoices_agencyId_idx" ON "invoices"("agencyId");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_agencyId_financialYear_seq_key" ON "invoices"("agencyId", "financialYear", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_agencyId_number_key" ON "invoices"("agencyId", "number");

-- CreateIndex
CREATE INDEX "leave_policy_agencyId_idx" ON "leave_policy"("agencyId");

-- CreateIndex
CREATE UNIQUE INDEX "leave_policy_agencyId_singleton_key" ON "leave_policy"("agencyId", "singleton");

-- CreateIndex
CREATE INDEX "leave_types_agencyId_idx" ON "leave_types"("agencyId");

-- CreateIndex
CREATE INDEX "permission_overrides_agencyId_idx" ON "permission_overrides"("agencyId");

-- CreateIndex
CREATE UNIQUE INDEX "permission_overrides_role_key" ON "permission_overrides"("agencyId", "role", "module", "action") WHERE ("role" IS NOT NULL);

-- CreateIndex
CREATE INDEX "pipeline_stage_rules_agencyId_idx" ON "pipeline_stage_rules"("agencyId");

-- CreateIndex
CREATE INDEX "rejection_reasons_agencyId_idx" ON "rejection_reasons"("agencyId");

-- CreateIndex
CREATE UNIQUE INDEX "rejection_reasons_agencyId_label_key" ON "rejection_reasons"("agencyId", "label");

-- CreateIndex
CREATE INDEX "retention_policies_agencyId_idx" ON "retention_policies"("agencyId");

-- CreateIndex
CREATE UNIQUE INDEX "retention_policies_agencyId_dataClass_key" ON "retention_policies"("agencyId", "dataClass");

-- CreateIndex
CREATE INDEX "retention_runs_agencyId_idx" ON "retention_runs"("agencyId");

-- CreateIndex
CREATE INDEX "scheduled_reports_agencyId_idx" ON "scheduled_reports"("agencyId");

-- AddForeignKey
ALTER TABLE "deduction_components" ADD CONSTRAINT "deduction_components_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "earning_components" ADD CONSTRAINT "earning_components_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employer_contribution_components" ADD CONSTRAINT "employer_contribution_components_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy" ADD CONSTRAINT "leave_policy_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_settings" ADD CONSTRAINT "company_settings_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app_settings" ADD CONSTRAINT "app_settings_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_series" ADD CONSTRAINT "invoice_series_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incentive_rules" ADD CONSTRAINT "incentive_rules_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scheduled_reports" ADD CONSTRAINT "scheduled_reports_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rejection_reasons" ADD CONSTRAINT "rejection_reasons_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retention_policies" ADD CONSTRAINT "retention_policies_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retention_runs" ADD CONSTRAINT "retention_runs_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_notes" ADD CONSTRAINT "invoice_notes_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_note_series" ADD CONSTRAINT "invoice_note_series_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_backups" ADD CONSTRAINT "data_backups_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_fields" ADD CONSTRAINT "candidate_fields_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permission_overrides" ADD CONSTRAINT "permission_overrides_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pipeline_stage_rules" ADD CONSTRAINT "pipeline_stage_rules_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateIndex (the case-insensitive name is unique inside the agency now)
CREATE UNIQUE INDEX "leave_types_name_lower_key" ON "leave_types"("agencyId", lower("name"));
