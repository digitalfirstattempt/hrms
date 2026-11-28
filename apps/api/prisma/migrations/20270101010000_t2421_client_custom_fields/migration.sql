-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "customFields" JSONB NOT NULL DEFAULT '{}';

-- The values are an object keyed by custom field id.
ALTER TABLE "clients" ADD CONSTRAINT "clients_custom_fields_object"
  CHECK (jsonb_typeof("customFields") = 'object');
