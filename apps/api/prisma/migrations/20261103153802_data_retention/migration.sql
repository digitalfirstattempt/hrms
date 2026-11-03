-- CreateEnum
CREATE TYPE "RetentionClass" AS ENUM ('LOGIN_RECORDS', 'ENDED_SESSIONS', 'READ_NOTIFICATIONS');

-- CreateEnum
CREATE TYPE "RetentionTrigger" AS ENUM ('AUTO', 'MANUAL');

-- CreateTable
CREATE TABLE "retention_policies" (
    "id" TEXT NOT NULL,
    "dataClass" "RetentionClass" NOT NULL,
    "days" INTEGER NOT NULL,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "retention_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retention_policy_changes" (
    "id" TEXT NOT NULL,
    "dataClass" "RetentionClass" NOT NULL,
    "fromDays" INTEGER NOT NULL,
    "toDays" INTEGER NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "retention_policy_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retention_runs" (
    "id" TEXT NOT NULL,
    "dataClass" "RetentionClass" NOT NULL,
    "trigger" "RetentionTrigger" NOT NULL,
    "ranById" TEXT,
    "days" INTEGER NOT NULL,
    "deleted" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "retention_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "retention_policies_dataClass_key" ON "retention_policies"("dataClass");

-- CreateIndex
CREATE INDEX "retention_policies_updatedById_idx" ON "retention_policies"("updatedById");

-- CreateIndex
CREATE INDEX "retention_policy_changes_dataClass_createdAt_idx" ON "retention_policy_changes"("dataClass", "createdAt");

-- CreateIndex
CREATE INDEX "retention_policy_changes_changedById_idx" ON "retention_policy_changes"("changedById");

-- CreateIndex
CREATE INDEX "retention_policy_changes_createdAt_idx" ON "retention_policy_changes"("createdAt");

-- CreateIndex
CREATE INDEX "retention_runs_dataClass_createdAt_idx" ON "retention_runs"("dataClass", "createdAt");

-- CreateIndex
CREATE INDEX "retention_runs_ranById_idx" ON "retention_runs"("ranById");

-- CreateIndex
CREATE INDEX "retention_runs_createdAt_idx" ON "retention_runs"("createdAt");

-- AddForeignKey
ALTER TABLE "retention_policies" ADD CONSTRAINT "retention_policies_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retention_policy_changes" ADD CONSTRAINT "retention_policy_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retention_runs" ADD CONSTRAINT "retention_runs_ranById_fkey" FOREIGN KEY ("ranById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
