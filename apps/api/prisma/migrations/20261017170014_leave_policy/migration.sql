-- Existing leave requests keep working: they join a seeded paid "General" type with no cap, and their day count is
-- their calendar days (the only way they were ever counted). Nothing is rewritten or dropped.

-- CreateEnum
CREATE TYPE "LeavePolicySubject" AS ENUM ('LEAVE_TYPE', 'HOLIDAY', 'WEEKLY_OFF');

-- AlterTable
ALTER TABLE "leave_requests" ADD COLUMN     "days" INTEGER,
ADD COLUMN     "leaveTypeId" TEXT;

-- CreateTable
CREATE TABLE "leave_types" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "paid" BOOLEAN NOT NULL DEFAULT true,
    "yearlyAllowanceDays" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "leave_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "holidays" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "holidays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_policy" (
    "id" TEXT NOT NULL,
    "singleton" BOOLEAN NOT NULL DEFAULT true,
    "weeklyOffDays" INTEGER[],
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "leave_policy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_policy_changes" (
    "id" TEXT NOT NULL,
    "subject" "LeavePolicySubject" NOT NULL,
    "subjectId" TEXT,
    "label" TEXT NOT NULL,
    "fromValue" JSONB,
    "toValue" JSONB,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "leave_policy_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "holidays_date_key" ON "holidays"("date");

-- CreateIndex
CREATE UNIQUE INDEX "leave_policy_singleton_key" ON "leave_policy"("singleton");

-- CreateIndex
CREATE INDEX "leave_policy_updatedById_idx" ON "leave_policy"("updatedById");

-- CreateIndex
CREATE INDEX "leave_policy_changes_subject_createdAt_idx" ON "leave_policy_changes"("subject", "createdAt");

-- CreateIndex
CREATE INDEX "leave_policy_changes_changedById_idx" ON "leave_policy_changes"("changedById");

-- CreateIndex
CREATE INDEX "leave_requests_leaveTypeId_idx" ON "leave_requests"("leaveTypeId");

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_leaveTypeId_fkey" FOREIGN KEY ("leaveTypeId") REFERENCES "leave_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy" ADD CONSTRAINT "leave_policy_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy_changes" ADD CONSTRAINT "leave_policy_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill: one 'General' type (paid, no allowance), then every existing request.
INSERT INTO "leave_types" ("id", "name", "paid", "yearlyAllowanceDays", "active", "updatedAt")
VALUES (gen_random_uuid()::text, 'General', true, NULL, true, CURRENT_TIMESTAMP);

UPDATE "leave_requests"
SET "leaveTypeId" = (SELECT "id" FROM "leave_types" WHERE "name" = 'General'),
    "days" = ("endDate" - "startDate") + 1;

ALTER TABLE "leave_requests" ALTER COLUMN "leaveTypeId" SET NOT NULL;
ALTER TABLE "leave_requests" ALTER COLUMN "days" SET NOT NULL;

-- Checks Prisma can't express.
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_days_range" CHECK ("days" BETWEEN 1 AND 31);
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_allowance_range" CHECK ("yearlyAllowanceDays" IS NULL OR ("paid" AND "yearlyAllowanceDays" BETWEEN 1 AND 366));
ALTER TABLE "leave_policy" ADD CONSTRAINT "leave_policy_singleton_true" CHECK ("singleton");
ALTER TABLE "leave_policy" ADD CONSTRAINT "leave_policy_weekly_off_days" CHECK ("weeklyOffDays" <@ ARRAY[0,1,2,3,4,5,6] AND cardinality("weeklyOffDays") <= 6);
CREATE UNIQUE INDEX "leave_types_name_lower_key" ON "leave_types" (lower("name"));
