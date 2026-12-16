-- Assets belong to an agency (tenant isolation). Add the column nullable, backfill it from the
-- user who created each asset, then make it required.
ALTER TABLE "assets" ADD COLUMN "agencyId" TEXT;

UPDATE "assets" a SET "agencyId" = u."agencyId" FROM "users" u WHERE u."id" = a."createdById";

ALTER TABLE "assets" ALTER COLUMN "agencyId" SET NOT NULL;

-- The tag is unique among live assets of one agency, not across all agencies.
DROP INDEX "assets_tag_key";

CREATE UNIQUE INDEX "assets_agencyId_tag_key" ON "assets"("agencyId", "tag") WHERE ("archivedAt" IS NULL);

CREATE INDEX "assets_agencyId_type_archivedAt_idx" ON "assets"("agencyId", "type", "archivedAt");

ALTER TABLE "assets" ADD CONSTRAINT "assets_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
