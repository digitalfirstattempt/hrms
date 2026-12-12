-- CreateEnum
CREATE TYPE "ClientCustomFieldType" AS ENUM ('TEXT', 'NUMBER', 'DATE', 'CHOICE');

-- CreateEnum
CREATE TYPE "ClientCustomFieldEditAction" AS ENUM ('CREATED', 'UPDATED', 'ARCHIVED');

-- AlterTable
ALTER TABLE "submissions" ADD COLUMN     "clientFieldAnswers" JSONB;

-- CreateTable
CREATE TABLE "client_custom_fields" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "type" "ClientCustomFieldType" NOT NULL,
    "options" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "required" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_custom_fields_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_custom_field_edits" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "action" "ClientCustomFieldEditAction" NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "reason" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_custom_field_edits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_custom_fields_agencyId_idx" ON "client_custom_fields"("agencyId");

-- CreateIndex
CREATE INDEX "client_custom_fields_clientId_position_idx" ON "client_custom_fields"("clientId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "client_custom_fields_clientId_label_key" ON "client_custom_fields"("clientId", "label") WHERE ("archivedAt" IS NULL);

-- CreateIndex
CREATE INDEX "client_custom_field_edits_clientId_createdAt_idx" ON "client_custom_field_edits"("clientId", "createdAt");

-- CreateIndex
CREATE INDEX "client_custom_field_edits_fieldId_idx" ON "client_custom_field_edits"("fieldId");

-- CreateIndex
CREATE INDEX "client_custom_field_edits_changedById_idx" ON "client_custom_field_edits"("changedById");

-- AddForeignKey
ALTER TABLE "client_custom_fields" ADD CONSTRAINT "client_custom_fields_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_custom_fields" ADD CONSTRAINT "client_custom_fields_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_custom_field_edits" ADD CONSTRAINT "client_custom_field_edits_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_custom_field_edits" ADD CONSTRAINT "client_custom_field_edits_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "client_custom_fields"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_custom_field_edits" ADD CONSTRAINT "client_custom_field_edits_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
