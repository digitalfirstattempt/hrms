-- T-1501, D-790: an old-system id is unique per agency, not across agencies.
ALTER TABLE "migration_records" ADD COLUMN "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

UPDATE "migration_records" r SET "agencyId" = u."agencyId"
FROM "migration_runs" m JOIN "users" u ON u."id" = m."createdById"
WHERE r."runId" = m."id";

DROP INDEX "migration_records_entity_externalId_key";
CREATE UNIQUE INDEX "migration_records_agencyId_entity_externalId_key" ON "migration_records"("agencyId", "entity", "externalId") WHERE ("releasedAt" IS NULL);
CREATE INDEX "migration_records_agencyId_idx" ON "migration_records"("agencyId");
