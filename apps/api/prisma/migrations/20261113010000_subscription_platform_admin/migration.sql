-- T-1520, D-803: the platform edits the plan catalogue (each edit is a row) and extends a trial or grants a comp period.
-- The new enum values are not used in this file (Postgres refuses that in the same transaction).
ALTER TYPE "SubscriptionChangeAction" ADD VALUE 'TRIAL_EXTENDED';
ALTER TYPE "SubscriptionChangeAction" ADD VALUE 'COMP_GRANTED';

-- CreateTable
CREATE TABLE "subscription_plan_changes" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "fromValue" JSONB,
    "toValue" JSONB NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscription_plan_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "subscription_plan_changes_planId_createdAt_idx" ON "subscription_plan_changes"("planId", "createdAt");

-- CreateIndex
CREATE INDEX "subscription_plan_changes_changedById_idx" ON "subscription_plan_changes"("changedById");

-- AddForeignKey
ALTER TABLE "subscription_plan_changes" ADD CONSTRAINT "subscription_plan_changes_planId_fkey" FOREIGN KEY ("planId") REFERENCES "subscription_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_plan_changes" ADD CONSTRAINT "subscription_plan_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
