-- T-2419, D-22407: candidate_fields becomes custom_fields, one definition table for every record kind.
-- Existing rows are candidate fields and keep working: entity defaults to CANDIDATE, ids and stored values do not move.

ALTER TABLE "candidate_fields" RENAME TO "custom_fields";
ALTER TABLE "custom_fields" RENAME CONSTRAINT "candidate_fields_pkey" TO "custom_fields_pkey";
ALTER TABLE "custom_fields" RENAME CONSTRAINT "candidate_fields_agencyId_fkey" TO "custom_fields_agencyId_fkey";

ALTER TYPE "CandidateFieldType" RENAME TO "CustomFieldType";
ALTER TYPE "CustomFieldType" ADD VALUE 'TEXTAREA';
ALTER TYPE "CustomFieldType" ADD VALUE 'MULTISELECT';
ALTER TYPE "CustomFieldType" ADD VALUE 'URL';
ALTER TYPE "CustomFieldType" ADD VALUE 'EMAIL';
ALTER TYPE "CustomFieldType" ADD VALUE 'PHONE';

CREATE TYPE "CustomFieldEntity" AS ENUM ('CANDIDATE', 'CLIENT', 'REQUIREMENT', 'VENDOR');

ALTER TABLE "custom_fields"
  ADD COLUMN "entity" "CustomFieldEntity" NOT NULL DEFAULT 'CANDIDATE',
  ADD COLUMN "sortOrder" INTEGER,
  ADD COLUMN "required" BOOLEAN NOT NULL DEFAULT false;

-- Existing rows keep the order the Owner added them: 0..n-1 per agency (and entity), oldest first.
UPDATE "custom_fields" f
SET "sortOrder" = o.rn
FROM (
  SELECT "id", (ROW_NUMBER() OVER (PARTITION BY "agencyId", "entity" ORDER BY "createdAt", "id") - 1)::INTEGER AS rn
  FROM "custom_fields"
) o
WHERE f."id" = o."id";

ALTER TABLE "custom_fields" ALTER COLUMN "sortOrder" SET NOT NULL, ALTER COLUMN "sortOrder" SET DEFAULT 0;

-- A live label is unique per entity (was per agency).
DROP INDEX "candidate_fields_agencyId_label_key";
CREATE UNIQUE INDEX "custom_fields_agencyId_entity_label_key" ON "custom_fields"("agencyId", "entity", "label") WHERE ("archivedAt" IS NULL);

ALTER INDEX "candidate_fields_agencyId_idx" RENAME TO "custom_fields_agencyId_idx";
CREATE INDEX "custom_fields_agencyId_entity_idx" ON "custom_fields"("agencyId", "entity");

-- A choice field (SELECT, MULTISELECT) has choices, every other type has none. The new values are compared as text:
-- a value added in this transaction cannot be used as an enum literal until it commits.
ALTER TABLE "custom_fields" DROP CONSTRAINT "candidate_fields_options_type";
ALTER TABLE "custom_fields" ADD CONSTRAINT "custom_fields_options_type"
  CHECK (
    ("type"::text IN ('SELECT', 'MULTISELECT') AND cardinality("options") > 0)
    OR ("type"::text NOT IN ('SELECT', 'MULTISELECT') AND cardinality("options") = 0)
  );
