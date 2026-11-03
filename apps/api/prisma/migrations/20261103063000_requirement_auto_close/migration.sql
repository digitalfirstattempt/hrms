-- CreateEnum
CREATE TYPE "RequirementFilledRule" AS ENUM ('OFF', 'HOLD', 'CLOSE');

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'REQUIREMENT_AUTO_STATUS';

-- AlterTable
ALTER TABLE "requirements" ADD COLUMN     "autoReopen" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "autoStatusAt" TIMESTAMP(3),
ADD COLUMN     "filledRule" "RequirementFilledRule" NOT NULL DEFAULT 'OFF';
