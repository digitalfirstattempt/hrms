-- T-1622, D-804: each settings change log row names the agency that made it, so a person who later moves keeps their old changes in the old agency.

ALTER TABLE "app_setting_changes" ADD COLUMN "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
UPDATE "app_setting_changes" c SET "agencyId" = u."agencyId" FROM "users" u WHERE u."id" = c."changedById";
CREATE INDEX "app_setting_changes_agencyId_createdAt_idx" ON "app_setting_changes"("agencyId", "createdAt");

ALTER TABLE "deduction_component_changes" ADD COLUMN "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
UPDATE "deduction_component_changes" c SET "agencyId" = u."agencyId" FROM "users" u WHERE u."id" = c."changedById";
CREATE INDEX "deduction_component_changes_agencyId_createdAt_idx" ON "deduction_component_changes"("agencyId", "createdAt");

ALTER TABLE "earning_component_changes" ADD COLUMN "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
UPDATE "earning_component_changes" c SET "agencyId" = u."agencyId" FROM "users" u WHERE u."id" = c."changedById";
CREATE INDEX "earning_component_changes_agencyId_createdAt_idx" ON "earning_component_changes"("agencyId", "createdAt");

ALTER TABLE "employer_contribution_component_changes" ADD COLUMN "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
UPDATE "employer_contribution_component_changes" c SET "agencyId" = u."agencyId" FROM "users" u WHERE u."id" = c."changedById";
CREATE INDEX "employer_contribution_component_changes_agencyId_createdAt_idx" ON "employer_contribution_component_changes"("agencyId", "createdAt");

ALTER TABLE "incentive_rule_changes" ADD COLUMN "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
UPDATE "incentive_rule_changes" c SET "agencyId" = u."agencyId" FROM "users" u WHERE u."id" = c."changedById";
CREATE INDEX "incentive_rule_changes_agencyId_createdAt_idx" ON "incentive_rule_changes"("agencyId", "createdAt");

ALTER TABLE "leave_policy_changes" ADD COLUMN "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
UPDATE "leave_policy_changes" c SET "agencyId" = u."agencyId" FROM "users" u WHERE u."id" = c."changedById";
CREATE INDEX "leave_policy_changes_agencyId_createdAt_idx" ON "leave_policy_changes"("agencyId", "createdAt");

ALTER TABLE "retention_policy_changes" ADD COLUMN "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
UPDATE "retention_policy_changes" c SET "agencyId" = u."agencyId" FROM "users" u WHERE u."id" = c."changedById";
CREATE INDEX "retention_policy_changes_agencyId_createdAt_idx" ON "retention_policy_changes"("agencyId", "createdAt");
