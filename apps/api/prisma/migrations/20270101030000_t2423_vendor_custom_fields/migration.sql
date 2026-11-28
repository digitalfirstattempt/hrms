-- AlterTable
ALTER TABLE "vendors" ADD COLUMN     "customFields" JSONB NOT NULL DEFAULT '{}';

-- The values are an object keyed by field id (T-2423, D-22407).
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_custom_fields_object"
  CHECK (jsonb_typeof("customFields") = 'object');
