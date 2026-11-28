-- AlterTable
ALTER TABLE "requirements" ADD COLUMN     "customFields" JSONB NOT NULL DEFAULT '{}';

-- The values are an object keyed by field id.
ALTER TABLE "requirements" ADD CONSTRAINT "requirements_custom_fields_object"
  CHECK (jsonb_typeof("customFields") = 'object');
