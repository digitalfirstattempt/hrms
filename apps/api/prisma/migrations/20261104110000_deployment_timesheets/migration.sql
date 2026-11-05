-- CreateEnum
CREATE TYPE "TimesheetStatus" AS ENUM ('DRAFT', 'VERIFIED', 'CLIENT_APPROVED');

-- CreateEnum
CREATE TYPE "TimesheetDayStatus" AS ENUM ('PRESENT', 'HALF_DAY', 'ABSENT', 'LEAVE', 'HOLIDAY', 'WEEK_OFF');

-- CreateTable
CREATE TABLE "deployment_timesheets" (
    "id" TEXT NOT NULL,
    "deploymentId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "status" "TimesheetStatus" NOT NULL DEFAULT 'DRAFT',
    "verifiedAt" TIMESTAMP(3),
    "verifiedById" TEXT,
    "approverName" TEXT,
    "approvedOn" DATE,
    "approvedNote" TEXT,
    "clientApprovedAt" TIMESTAMP(3),
    "clientApprovedById" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "deployment_timesheets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deployment_timesheet_days" (
    "id" TEXT NOT NULL,
    "timesheetId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "status" "TimesheetDayStatus" NOT NULL,
    "workedMinutes" INTEGER,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "deployment_timesheet_days_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deployment_timesheet_changes" (
    "id" TEXT NOT NULL,
    "timesheetId" TEXT NOT NULL,
    "fromStatus" "TimesheetStatus",
    "toStatus" "TimesheetStatus" NOT NULL,
    "note" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "deployment_timesheet_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deployment_timesheet_evidence" (
    "id" TEXT NOT NULL,
    "timesheetId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "deployment_timesheet_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "deployment_timesheets_month_status_idx" ON "deployment_timesheets"("month", "status");

-- CreateIndex
CREATE INDEX "deployment_timesheets_createdById_idx" ON "deployment_timesheets"("createdById");

-- CreateIndex
CREATE INDEX "deployment_timesheets_verifiedById_idx" ON "deployment_timesheets"("verifiedById");

-- CreateIndex
CREATE INDEX "deployment_timesheets_clientApprovedById_idx" ON "deployment_timesheets"("clientApprovedById");

-- CreateIndex
CREATE UNIQUE INDEX "deployment_timesheets_deploymentId_month_key" ON "deployment_timesheets"("deploymentId", "month");

-- CreateIndex
CREATE UNIQUE INDEX "deployment_timesheet_days_timesheetId_day_key" ON "deployment_timesheet_days"("timesheetId", "day");

-- CreateIndex
CREATE INDEX "deployment_timesheet_changes_timesheetId_createdAt_idx" ON "deployment_timesheet_changes"("timesheetId", "createdAt");

-- CreateIndex
CREATE INDEX "deployment_timesheet_changes_changedById_idx" ON "deployment_timesheet_changes"("changedById");

-- CreateIndex
CREATE INDEX "deployment_timesheet_evidence_timesheetId_idx" ON "deployment_timesheet_evidence"("timesheetId");

-- CreateIndex
CREATE INDEX "deployment_timesheet_evidence_uploadedById_idx" ON "deployment_timesheet_evidence"("uploadedById");

-- AddForeignKey
ALTER TABLE "deployment_timesheets" ADD CONSTRAINT "deployment_timesheets_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES "employee_deployments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployment_timesheets" ADD CONSTRAINT "deployment_timesheets_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployment_timesheets" ADD CONSTRAINT "deployment_timesheets_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployment_timesheets" ADD CONSTRAINT "deployment_timesheets_clientApprovedById_fkey" FOREIGN KEY ("clientApprovedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployment_timesheet_days" ADD CONSTRAINT "deployment_timesheet_days_timesheetId_fkey" FOREIGN KEY ("timesheetId") REFERENCES "deployment_timesheets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployment_timesheet_changes" ADD CONSTRAINT "deployment_timesheet_changes_timesheetId_fkey" FOREIGN KEY ("timesheetId") REFERENCES "deployment_timesheets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployment_timesheet_changes" ADD CONSTRAINT "deployment_timesheet_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployment_timesheet_evidence" ADD CONSTRAINT "deployment_timesheet_evidence_timesheetId_fkey" FOREIGN KEY ("timesheetId") REFERENCES "deployment_timesheets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployment_timesheet_evidence" ADD CONSTRAINT "deployment_timesheet_evidence_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- T-898, D-309: a timesheet is for a whole month, a day carries hours only when worked, and each status
-- keeps the columns it needs.
ALTER TABLE "deployment_timesheets" ADD CONSTRAINT "deployment_timesheets_month_check" CHECK (EXTRACT(DAY FROM "month") = 1);
ALTER TABLE "deployment_timesheets" ADD CONSTRAINT "deployment_timesheets_verified_check" CHECK ("status" = 'DRAFT' OR ("verifiedAt" IS NOT NULL AND "verifiedById" IS NOT NULL));
ALTER TABLE "deployment_timesheets" ADD CONSTRAINT "deployment_timesheets_approved_check" CHECK ("status" <> 'CLIENT_APPROVED' OR ("approverName" IS NOT NULL AND "approvedOn" IS NOT NULL AND "clientApprovedAt" IS NOT NULL AND "clientApprovedById" IS NOT NULL));
ALTER TABLE "deployment_timesheet_days" ADD CONSTRAINT "deployment_timesheet_days_minutes_check" CHECK ("workedMinutes" IS NULL OR ("workedMinutes" BETWEEN 0 AND 1440 AND "status" IN ('PRESENT', 'HALF_DAY')));
