-- CreateEnum
CREATE TYPE "RewardStatus" AS ENUM ('GIVEN', 'CLAIMED', 'HANDED_OVER');

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'REWARD_CLAIMED';

-- AlterTable
ALTER TABLE "performance_rewards" ADD COLUMN     "claimedAt" TIMESTAMP(3),
ADD COLUMN     "gift" TEXT,
ADD COLUMN     "handedOverAt" TIMESTAMP(3),
ADD COLUMN     "status" "RewardStatus" NOT NULL DEFAULT 'GIVEN';

-- CreateTable
CREATE TABLE "performance_reward_status_changes" (
    "id" TEXT NOT NULL,
    "rewardId" TEXT NOT NULL,
    "fromStatus" "RewardStatus",
    "toStatus" "RewardStatus" NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "performance_reward_status_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "performance_reward_status_changes_rewardId_idx" ON "performance_reward_status_changes"("rewardId");

-- CreateIndex
CREATE INDEX "performance_reward_status_changes_changedById_idx" ON "performance_reward_status_changes"("changedById");

-- AddForeignKey
ALTER TABLE "performance_reward_status_changes" ADD CONSTRAINT "performance_reward_status_changes_rewardId_fkey" FOREIGN KEY ("rewardId") REFERENCES "performance_rewards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "performance_reward_status_changes" ADD CONSTRAINT "performance_reward_status_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Rules Prisma can't express (T-815, D-141): a gift is 1 to 200 characters, and the status, its dates and the gift agree.
ALTER TABLE "performance_rewards" ADD CONSTRAINT "performance_rewards_gift_length" CHECK ("gift" IS NULL OR (length(btrim("gift")) > 0 AND char_length("gift") <= 200));
ALTER TABLE "performance_rewards" ADD CONSTRAINT "performance_rewards_status_dates" CHECK (
  ("status" = 'GIVEN' AND "claimedAt" IS NULL AND "handedOverAt" IS NULL)
  OR ("status" = 'CLAIMED' AND "gift" IS NOT NULL AND "claimedAt" IS NOT NULL AND "handedOverAt" IS NULL)
  OR ("status" = 'HANDED_OVER' AND "gift" IS NOT NULL AND "claimedAt" IS NOT NULL AND "handedOverAt" IS NOT NULL)
);

-- Rewards given before this change get their first log row, so every reward has one (given by the giver, at its creation).
INSERT INTO "performance_reward_status_changes" ("id", "rewardId", "fromStatus", "toStatus", "changedById", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, "id", NULL, 'GIVEN', "grantedById", "createdAt", "createdAt" FROM "performance_rewards";
