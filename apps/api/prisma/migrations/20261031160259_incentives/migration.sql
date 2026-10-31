-- CreateEnum
CREATE TYPE "IncentiveRuleKind" AS ENUM ('PER_JOINING', 'PERCENT_OF_FEE', 'SLAB');

-- CreateEnum
CREATE TYPE "IncentiveRoleScope" AS ENUM ('RECRUITER', 'TL');

-- CreateEnum
CREATE TYPE "IncentiveStatus" AS ENUM ('PENDING', 'APPROVED', 'PAID', 'REJECTED', 'CANCELLED', 'LAPSED');

-- CreateEnum
CREATE TYPE "IncentivePaidVia" AS ENUM ('PAYSLIP', 'DIRECT');

-- CreateEnum
CREATE TYPE "IncentiveEventKind" AS ENUM ('RAISED', 'APPROVED', 'REJECTED', 'PAID', 'REVERSED', 'CANCELLED', 'LAPSED');

-- CreateEnum
CREATE TYPE "IncentiveRuleAction" AS ENUM ('CREATED', 'UPDATED', 'ARCHIVED');

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'INCENTIVE_APPROVED';

-- DropForeignKey
ALTER TABLE "payslip_earnings" DROP CONSTRAINT "payslip_earnings_componentId_fkey";

-- AlterTable
ALTER TABLE "payslip_earnings" ALTER COLUMN "componentId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "incentive_rules" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "roleScope" "IncentiveRoleScope" NOT NULL,
    "kind" "IncentiveRuleKind" NOT NULL,
    "amountPaise" INTEGER,
    "basisPoints" INTEGER,
    "clientId" TEXT,
    "activeFrom" DATE NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "incentive_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incentive_rule_slabs" (
    "id" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "fromJoinings" INTEGER NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "incentive_rule_slabs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incentive_rule_changes" (
    "id" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "action" "IncentiveRuleAction" NOT NULL,
    "fromValue" JSONB,
    "toValue" JSONB,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "incentive_rule_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incentives" (
    "id" TEXT NOT NULL,
    "code" SERIAL NOT NULL,
    "ruleId" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "joiningId" TEXT,
    "month" DATE NOT NULL,
    "ruleName" TEXT NOT NULL,
    "kind" "IncentiveRuleKind" NOT NULL,
    "basisPoints" INTEGER,
    "ratePaise" INTEGER,
    "feePaise" INTEGER,
    "joiningCount" INTEGER,
    "amountPaise" INTEGER NOT NULL,
    "dueOn" DATE NOT NULL,
    "status" "IncentiveStatus" NOT NULL DEFAULT 'PENDING',
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "reason" TEXT,
    "paidVia" "IncentivePaidVia",
    "paidOn" DATE,
    "method" "PaymentMethod",
    "reference" TEXT,
    "paidById" TEXT,
    "payslipId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "incentives_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incentive_events" (
    "id" TEXT NOT NULL,
    "incentiveId" TEXT NOT NULL,
    "kind" "IncentiveEventKind" NOT NULL,
    "fromStatus" "IncentiveStatus",
    "toStatus" "IncentiveStatus" NOT NULL,
    "note" TEXT,
    "byId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "incentive_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "incentive_rules_createdById_idx" ON "incentive_rules"("createdById");

-- CreateIndex
CREATE INDEX "incentive_rules_clientId_idx" ON "incentive_rules"("clientId");

-- CreateIndex
CREATE INDEX "incentive_rules_archivedAt_active_idx" ON "incentive_rules"("archivedAt", "active");

-- CreateIndex
CREATE UNIQUE INDEX "incentive_rule_slabs_ruleId_fromJoinings_key" ON "incentive_rule_slabs"("ruleId", "fromJoinings");

-- CreateIndex
CREATE INDEX "incentive_rule_changes_ruleId_idx" ON "incentive_rule_changes"("ruleId");

-- CreateIndex
CREATE INDEX "incentive_rule_changes_changedById_idx" ON "incentive_rule_changes"("changedById");

-- CreateIndex
CREATE UNIQUE INDEX "incentives_code_key" ON "incentives"("code");

-- CreateIndex
CREATE INDEX "incentives_recipientId_month_idx" ON "incentives"("recipientId", "month");

-- CreateIndex
CREATE INDEX "incentives_status_month_idx" ON "incentives"("status", "month");

-- CreateIndex
CREATE INDEX "incentives_ruleId_idx" ON "incentives"("ruleId");

-- CreateIndex
CREATE INDEX "incentives_joiningId_idx" ON "incentives"("joiningId");

-- CreateIndex
CREATE INDEX "incentives_approvedById_idx" ON "incentives"("approvedById");

-- CreateIndex
CREATE INDEX "incentives_paidById_idx" ON "incentives"("paidById");

-- CreateIndex
CREATE INDEX "incentives_payslipId_idx" ON "incentives"("payslipId");

-- CreateIndex
CREATE UNIQUE INDEX "incentives_ruleId_joiningId_key" ON "incentives"("ruleId", "joiningId") WHERE ("joiningId" IS NOT NULL AND "status" <> 'LAPSED');

-- CreateIndex
CREATE UNIQUE INDEX "incentives_ruleId_recipientId_month_key" ON "incentives"("ruleId", "recipientId", "month") WHERE ("joiningId" IS NULL AND "status" <> 'LAPSED');

-- CreateIndex
CREATE INDEX "incentive_events_incentiveId_idx" ON "incentive_events"("incentiveId");

-- CreateIndex
CREATE INDEX "incentive_events_byId_idx" ON "incentive_events"("byId");

-- AddForeignKey
ALTER TABLE "payslip_earnings" ADD CONSTRAINT "payslip_earnings_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "earning_components"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incentive_rules" ADD CONSTRAINT "incentive_rules_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incentive_rules" ADD CONSTRAINT "incentive_rules_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incentive_rule_slabs" ADD CONSTRAINT "incentive_rule_slabs_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "incentive_rules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incentive_rule_changes" ADD CONSTRAINT "incentive_rule_changes_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "incentive_rules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incentive_rule_changes" ADD CONSTRAINT "incentive_rule_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incentives" ADD CONSTRAINT "incentives_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "incentive_rules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incentives" ADD CONSTRAINT "incentives_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incentives" ADD CONSTRAINT "incentives_joiningId_fkey" FOREIGN KEY ("joiningId") REFERENCES "joinings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incentives" ADD CONSTRAINT "incentives_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incentives" ADD CONSTRAINT "incentives_paidById_fkey" FOREIGN KEY ("paidById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incentives" ADD CONSTRAINT "incentives_payslipId_fkey" FOREIGN KEY ("payslipId") REFERENCES "payslips"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incentive_events" ADD CONSTRAINT "incentive_events_incentiveId_fkey" FOREIGN KEY ("incentiveId") REFERENCES "incentives"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incentive_events" ADD CONSTRAINT "incentive_events_byId_fkey" FOREIGN KEY ("byId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A rule's values match its kind: a flat amount, a share of the fee, or tiers in `incentive_rule_slabs`.
ALTER TABLE "incentive_rules" ADD CONSTRAINT "incentive_rules_kind_values" CHECK (
  ("kind" = 'PER_JOINING' AND "amountPaise" > 0 AND "basisPoints" IS NULL)
  OR ("kind" = 'PERCENT_OF_FEE' AND "basisPoints" BETWEEN 1 AND 10000 AND "amountPaise" IS NULL)
  OR ("kind" = 'SLAB' AND "amountPaise" IS NULL AND "basisPoints" IS NULL)
);
ALTER TABLE "incentive_rules" ADD CONSTRAINT "incentive_rules_activeFrom_first_of_month" CHECK (EXTRACT(DAY FROM "activeFrom") = 1);
ALTER TABLE "incentive_rule_slabs" ADD CONSTRAINT "incentive_rule_slabs_values" CHECK ("fromJoinings" >= 1 AND "amountPaise" > 0);

-- An incentive: money above zero; a joining exactly when the rule is not a slab; month is the first day.
ALTER TABLE "incentives" ADD CONSTRAINT "incentives_amount_positive" CHECK ("amountPaise" > 0);
ALTER TABLE "incentives" ADD CONSTRAINT "incentives_month_first_of_month" CHECK (EXTRACT(DAY FROM "month") = 1);
ALTER TABLE "incentives" ADD CONSTRAINT "incentives_joining_or_slab" CHECK (
  ("kind" = 'SLAB' AND "joiningId" IS NULL AND "joiningCount" >= 1 AND "ratePaise" > 0 AND "feePaise" IS NULL AND "basisPoints" IS NULL)
  OR ("kind" = 'PER_JOINING' AND "joiningId" IS NOT NULL AND "ratePaise" > 0 AND "joiningCount" IS NULL AND "feePaise" IS NULL AND "basisPoints" IS NULL)
  OR ("kind" = 'PERCENT_OF_FEE' AND "joiningId" IS NOT NULL AND "feePaise" > 0 AND "basisPoints" BETWEEN 1 AND 10000 AND "ratePaise" IS NULL AND "joiningCount" IS NULL)
);
-- Approval is recorded from APPROVED on (and stays when a payment is reversed); a reason exactly on rejected, cancelled and lapsed.
ALTER TABLE "incentives" ADD CONSTRAINT "incentives_approval_columns" CHECK (
  ("status" IN ('APPROVED', 'PAID') AND "approvedById" IS NOT NULL AND "approvedAt" IS NOT NULL)
  OR ("status" NOT IN ('APPROVED', 'PAID'))
);
ALTER TABLE "incentives" ADD CONSTRAINT "incentives_reason_columns" CHECK (
  ("status" IN ('REJECTED', 'CANCELLED', 'LAPSED') AND "reason" IS NOT NULL)
  OR ("status" NOT IN ('REJECTED', 'CANCELLED', 'LAPSED') AND "reason" IS NULL)
);
-- The payment: all of it when PAID, none otherwise; on a payslip or by hand.
ALTER TABLE "incentives" ADD CONSTRAINT "incentives_payment_columns" CHECK (
  ("status" = 'PAID' AND "paidVia" = 'PAYSLIP' AND "payslipId" IS NOT NULL AND "paidOn" IS NULL AND "method" IS NULL AND "paidById" IS NULL)
  OR ("status" = 'PAID' AND "paidVia" = 'DIRECT' AND "paidOn" IS NOT NULL AND "method" IS NOT NULL AND "paidById" IS NOT NULL AND "payslipId" IS NULL)
  OR ("status" <> 'PAID' AND "paidVia" IS NULL AND "paidOn" IS NULL AND "method" IS NULL AND "reference" IS NULL AND "paidById" IS NULL AND "payslipId" IS NULL)
);
