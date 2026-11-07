-- Feature and usage limits (T-824, F-091, D-730 to D-734).

-- CreateEnum
CREATE TYPE "UsageKind" AS ENUM ('AI_CALLS', 'API_CALLS');

-- AlterTable: plan caps, null = no cap
ALTER TABLE "subscription_plans"
    ADD COLUMN "maxSeats" INTEGER,
    ADD COLUMN "maxBranches" INTEGER,
    ADD COLUMN "maxStorageMb" INTEGER,
    ADD COLUMN "maxAiCalls" INTEGER,
    ADD COLUMN "maxApiCalls" INTEGER;

ALTER TABLE "subscription_plans" ADD CONSTRAINT "subscription_plans_limits_check" CHECK (
    ("maxSeats" IS NULL OR "maxSeats" >= 1)
    AND ("maxBranches" IS NULL OR "maxBranches" >= 0)
    AND ("maxStorageMb" IS NULL OR "maxStorageMb" >= 0)
    AND ("maxAiCalls" IS NULL OR "maxAiCalls" >= 0)
    AND ("maxApiCalls" IS NULL OR "maxApiCalls" >= 0)
);

-- The catalogue's limits. Scale has no cap, so the first agency (yearly Scale) keeps working unchanged.
UPDATE "subscription_plans" SET "maxSeats" = 10, "maxBranches" = 1, "maxStorageMb" = 1024, "maxAiCalls" = 100, "maxApiCalls" = 10000 WHERE "code" = 'STARTER';
UPDATE "subscription_plans" SET "maxSeats" = 50, "maxBranches" = 5, "maxStorageMb" = 10240, "maxAiCalls" = 1000, "maxApiCalls" = 100000 WHERE "code" = 'GROWTH';

-- CreateTable
CREATE TABLE "agency_usage" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "kind" "UsageKind" NOT NULL,
    "periodStart" DATE NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agency_usage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agency_usage_agencyId_kind_periodStart_key" ON "agency_usage"("agencyId", "kind", "periodStart");

-- AddForeignKey
ALTER TABLE "agency_usage" ADD CONSTRAINT "agency_usage_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
