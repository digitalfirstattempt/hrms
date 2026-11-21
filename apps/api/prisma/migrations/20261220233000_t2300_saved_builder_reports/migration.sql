-- T-2300: saved custom report builder definitions, and schedules that mail one.
CREATE TABLE "saved_builder_reports" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "dataset" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "columns" TEXT[],
    "q" TEXT,
    "filter" TEXT,
    "period" "SavedPeriod",
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "saved_builder_reports_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "saved_builder_reports_ownerId_dataset_archivedAt_idx" ON "saved_builder_reports"("ownerId", "dataset", "archivedAt");
CREATE INDEX "saved_builder_reports_agencyId_idx" ON "saved_builder_reports"("agencyId");

ALTER TABLE "saved_builder_reports" ADD CONSTRAINT "saved_builder_reports_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "saved_builder_reports" ADD CONSTRAINT "saved_builder_reports_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Existing rows all have a kind, so the new CHECK holds for them.
ALTER TABLE "scheduled_reports" ALTER COLUMN "kind" DROP NOT NULL;
ALTER TABLE "scheduled_reports" ADD COLUMN "builderReportId" TEXT;
CREATE INDEX "scheduled_reports_builderReportId_idx" ON "scheduled_reports"("builderReportId");
ALTER TABLE "scheduled_reports" ADD CONSTRAINT "scheduled_reports_builderReportId_fkey" FOREIGN KEY ("builderReportId") REFERENCES "saved_builder_reports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "scheduled_reports" ADD CONSTRAINT "scheduled_reports_source_check" CHECK (("kind" IS NULL) <> ("builderReportId" IS NULL));
