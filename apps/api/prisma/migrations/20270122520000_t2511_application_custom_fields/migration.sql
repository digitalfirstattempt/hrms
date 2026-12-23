-- AlterTable
ALTER TABLE "custom_fields" ADD COLUMN     "askOnApplicationForms" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "job_applications" ADD COLUMN     "customFields" JSONB;

-- Prisma cannot express a CHECK: the answers are one JSON object, like candidates.customFields (T-2511).
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_custom_fields_object"
  CHECK ("customFields" IS NULL OR jsonb_typeof("customFields") = 'object');
