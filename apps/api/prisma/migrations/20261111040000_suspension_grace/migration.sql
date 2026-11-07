-- AlterEnum
ALTER TYPE "SubscriptionChangeAction" ADD VALUE 'SUSPENDED';
ALTER TYPE "SubscriptionChangeAction" ADD VALUE 'REACTIVATED';

-- CreateEnum
CREATE TYPE "SubscriptionNoticeKind" AS ENUM ('EXPIRING_7', 'EXPIRING_1', 'LAPSED');

-- AlterTable
ALTER TABLE "agency_subscriptions" ADD COLUMN "graceUntil" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "subscription_notices" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "kind" "SubscriptionNoticeKind" NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_notices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "subscription_notices_subscriptionId_kind_periodEnd_key" ON "subscription_notices"("subscriptionId", "kind", "periodEnd");

-- AddForeignKey
ALTER TABLE "subscription_notices" ADD CONSTRAINT "subscription_notices_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "agency_subscriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
