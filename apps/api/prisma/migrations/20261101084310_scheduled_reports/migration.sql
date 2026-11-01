-- CreateEnum
CREATE TYPE "ReportKind" AS ENUM ('RECRUITER', 'TEAM', 'CLIENT', 'JOB', 'VENDOR', 'CLIENT_BILLING', 'EXPENSES');

-- CreateEnum
CREATE TYPE "ScheduleFrequency" AS ENUM ('WEEKLY', 'MONTHLY');

-- CreateEnum
CREATE TYPE "ScheduledReportRunStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- CreateTable
CREATE TABLE "scheduled_reports" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "kind" "ReportKind" NOT NULL,
    "statusFilter" TEXT,
    "frequency" "ScheduleFrequency" NOT NULL,
    "weekday" INTEGER,
    "dayOfMonth" INTEGER,
    "sendMinute" INTEGER NOT NULL,
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "activeFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "scheduled_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scheduled_report_recipients" (
    "id" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "scheduled_report_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scheduled_report_runs" (
    "id" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "status" "ScheduledReportRunStatus" NOT NULL,
    "error" TEXT,
    "rowCount" INTEGER,
    "recipientCount" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "scheduled_report_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "scheduled_reports_ownerId_idx" ON "scheduled_reports"("ownerId");

-- CreateIndex
CREATE INDEX "scheduled_reports_archivedAt_paused_idx" ON "scheduled_reports"("archivedAt", "paused");

-- CreateIndex
CREATE INDEX "scheduled_report_recipients_userId_idx" ON "scheduled_report_recipients"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "scheduled_report_recipients_scheduleId_userId_key" ON "scheduled_report_recipients"("scheduleId", "userId");

-- CreateIndex
CREATE INDEX "scheduled_report_runs_status_createdAt_idx" ON "scheduled_report_runs"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "scheduled_report_runs_scheduleId_dueAt_key" ON "scheduled_report_runs"("scheduleId", "dueAt");

-- AddForeignKey
ALTER TABLE "scheduled_reports" ADD CONSTRAINT "scheduled_reports_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scheduled_report_recipients" ADD CONSTRAINT "scheduled_report_recipients_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "scheduled_reports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scheduled_report_recipients" ADD CONSTRAINT "scheduled_report_recipients_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scheduled_report_runs" ADD CONSTRAINT "scheduled_report_runs_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "scheduled_reports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A weekly schedule has an ISO weekday and no day of the month; a monthly one the reverse (T-811).
ALTER TABLE "scheduled_reports"
  ADD CONSTRAINT "scheduled_reports_cadence_check" CHECK (
    ("frequency" = 'WEEKLY' AND "weekday" BETWEEN 1 AND 7 AND "dayOfMonth" IS NULL)
    OR ("frequency" = 'MONTHLY' AND "dayOfMonth" BETWEEN 1 AND 28 AND "weekday" IS NULL)
  );

ALTER TABLE "scheduled_reports"
  ADD CONSTRAINT "scheduled_reports_send_minute_check" CHECK ("sendMinute" BETWEEN 0 AND 1439);
