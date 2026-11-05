-- CreateEnum
CREATE TYPE "CandidateFieldType" AS ENUM ('TEXT', 'NUMBER', 'DATE', 'BOOLEAN', 'SELECT');

-- AlterTable
ALTER TABLE "candidates" ADD COLUMN     "customFields" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "candidate_fields" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "type" "CandidateFieldType" NOT NULL,
    "options" TEXT[],
    "hint" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "candidate_fields_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "candidate_fields_label_key" ON "candidate_fields"("label") WHERE ("archivedAt" IS NULL);

-- A SELECT field has choices, every other type has none.
ALTER TABLE "candidate_fields" ADD CONSTRAINT "candidate_fields_options_type"
  CHECK (("type" = 'SELECT' AND cardinality("options") > 0) OR ("type" <> 'SELECT' AND cardinality("options") = 0));

-- The values are an object keyed by field id.
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_custom_fields_object"
  CHECK (jsonb_typeof("customFields") = 'object');
