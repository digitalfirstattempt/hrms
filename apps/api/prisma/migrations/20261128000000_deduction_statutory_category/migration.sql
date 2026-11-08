-- CreateEnum
CREATE TYPE "DeductionCategory" AS ENUM ('EMPLOYEE_PF', 'OTHER');

-- AlterTable
ALTER TABLE "deduction_components" ADD COLUMN     "category" "DeductionCategory" NOT NULL DEFAULT 'OTHER';
