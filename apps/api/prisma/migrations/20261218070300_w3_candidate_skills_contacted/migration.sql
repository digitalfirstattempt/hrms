-- AlterEnum
ALTER TYPE "ContactOutcome" ADD VALUE 'CONTACTED';

-- AlterTable
ALTER TABLE "candidates" ADD COLUMN     "skills" TEXT;
