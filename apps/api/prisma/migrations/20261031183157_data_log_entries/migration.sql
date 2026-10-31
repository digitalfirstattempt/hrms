-- CreateEnum
CREATE TYPE "DataLogStatus" AS ENUM ('NEW', 'CONTACTED', 'INTERESTED', 'CALLBACK', 'NOT_INTERESTED', 'CLOSED');

-- CreateTable
CREATE TABLE "data_log_entries" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "source" "LeadSource" NOT NULL,
    "status" "DataLogStatus" NOT NULL DEFAULT 'NEW',
    "nextFollowUpOn" DATE,
    "remark" TEXT,
    "ownerId" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "data_log_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "data_log_entries_ownerId_createdAt_idx" ON "data_log_entries"("ownerId", "createdAt");

-- CreateIndex
CREATE INDEX "data_log_entries_ownerId_status_idx" ON "data_log_entries"("ownerId", "status");

-- CreateIndex
CREATE INDEX "data_log_entries_ownerId_source_idx" ON "data_log_entries"("ownerId", "source");

-- CreateIndex
CREATE UNIQUE INDEX "data_log_entries_ownerId_phone_key" ON "data_log_entries"("ownerId", "phone");

-- AddForeignKey
ALTER TABLE "data_log_entries" ADD CONSTRAINT "data_log_entries_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The stored phone is an Indian mobile number in its 10-digit form (D-025).
ALTER TABLE "data_log_entries" ADD CONSTRAINT "data_log_entries_phone_mobile" CHECK ("phone" ~ '^[6-9][0-9]{9}$');
