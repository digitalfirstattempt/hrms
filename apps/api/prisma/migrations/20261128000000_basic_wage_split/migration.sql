-- CreateEnum
CREATE TYPE "WageBase" AS ENUM ('GROSS', 'BASIC');

-- AlterTable
ALTER TABLE "employer_contribution_components" ADD COLUMN     "wageBase" "WageBase" NOT NULL DEFAULT 'GROSS';

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "basicSalaryPaise" INTEGER;
