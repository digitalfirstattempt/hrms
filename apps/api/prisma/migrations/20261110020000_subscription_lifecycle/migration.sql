-- CreateEnum
CREATE TYPE "BillingInterval" AS ENUM ('MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('TRIALING', 'ACTIVE', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "SubscriptionChangeAction" AS ENUM ('TRIAL_STARTED', 'SUBSCRIBED', 'UPGRADED', 'DOWNGRADE_SCHEDULED', 'CHANGE_UNSCHEDULED', 'CANCEL_SCHEDULED', 'RESUMED', 'RENEWED', 'CANCELLED', 'TRIAL_EXPIRED');

-- CreateTable
CREATE TABLE "subscription_plans" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "monthlyPaise" INTEGER NOT NULL,
    "yearlyPaise" INTEGER NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscription_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agency_subscriptions" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "interval" "BillingInterval" NOT NULL,
    "status" "SubscriptionStatus" NOT NULL,
    "pricePaise" INTEGER NOT NULL,
    "trialEndsAt" TIMESTAMP(3),
    "currentPeriodStart" TIMESTAMP(3) NOT NULL,
    "currentPeriodEnd" TIMESTAMP(3) NOT NULL,
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "cancelledAt" TIMESTAMP(3),
    "pendingPlanId" TEXT,
    "pendingInterval" "BillingInterval",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agency_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_changes" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "action" "SubscriptionChangeAction" NOT NULL,
    "fromValue" JSONB,
    "toValue" JSONB NOT NULL,
    "changedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscription_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "subscription_plans_code_key" ON "subscription_plans"("code");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_plans_sortOrder_key" ON "subscription_plans"("sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "agency_subscriptions_agencyId_key" ON "agency_subscriptions"("agencyId");

-- CreateIndex
CREATE INDEX "agency_subscriptions_status_currentPeriodEnd_idx" ON "agency_subscriptions"("status", "currentPeriodEnd");

-- CreateIndex
CREATE INDEX "agency_subscriptions_planId_idx" ON "agency_subscriptions"("planId");

-- CreateIndex
CREATE INDEX "agency_subscriptions_pendingPlanId_idx" ON "agency_subscriptions"("pendingPlanId");

-- CreateIndex
CREATE INDEX "subscription_changes_subscriptionId_createdAt_idx" ON "subscription_changes"("subscriptionId", "createdAt");

-- CreateIndex
CREATE INDEX "subscription_changes_changedById_idx" ON "subscription_changes"("changedById");

-- AddForeignKey
ALTER TABLE "agency_subscriptions" ADD CONSTRAINT "agency_subscriptions_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agency_subscriptions" ADD CONSTRAINT "agency_subscriptions_planId_fkey" FOREIGN KEY ("planId") REFERENCES "subscription_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agency_subscriptions" ADD CONSTRAINT "agency_subscriptions_pendingPlanId_fkey" FOREIGN KEY ("pendingPlanId") REFERENCES "subscription_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_changes" ADD CONSTRAINT "subscription_changes_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "agency_subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_changes" ADD CONSTRAINT "subscription_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Rules the API also checks (T-823, D-680)
ALTER TABLE "subscription_plans" ADD CONSTRAINT "subscription_plans_prices_check" CHECK ("monthlyPaise" >= 0 AND "yearlyPaise" >= 0);
ALTER TABLE "agency_subscriptions" ADD CONSTRAINT "agency_subscriptions_period_check" CHECK ("currentPeriodEnd" > "currentPeriodStart" AND "pricePaise" >= 0);
ALTER TABLE "agency_subscriptions" ADD CONSTRAINT "agency_subscriptions_pending_check" CHECK (("pendingPlanId" IS NULL) = ("pendingInterval" IS NULL));

-- The plan catalogue (amounts in paise; a year is ten months).
INSERT INTO "subscription_plans" ("id", "code", "name", "description", "monthlyPaise", "yearlyPaise", "sortOrder", "updatedAt") VALUES
  (gen_random_uuid(), 'STARTER', 'Starter', 'For a small agency getting its pipeline in order.', 499900, 4999000, 1, now()),
  (gen_random_uuid(), 'GROWTH', 'Growth', 'For a growing team with several clients and vendors.', 1499900, 14999000, 2, now()),
  (gen_random_uuid(), 'SCALE', 'Scale', 'For a large agency with many teams and branches.', 3999900, 39999000, 3, now());

-- Every agency that exists now keeps working: an active yearly Scale subscription from today.
INSERT INTO "agency_subscriptions" ("id", "agencyId", "planId", "interval", "status", "pricePaise", "currentPeriodStart", "currentPeriodEnd", "updatedAt")
SELECT gen_random_uuid(), a."id", p."id", 'YEARLY', 'ACTIVE', p."yearlyPaise", now(), now() + interval '1 year', now()
FROM "agencies" a CROSS JOIN "subscription_plans" p WHERE p."code" = 'SCALE';
