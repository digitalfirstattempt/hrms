-- CreateEnum
CREATE TYPE "RequirementSalaryBasis" AS ENUM ('MONTHLY_CTC', 'ANNUAL_CTC', 'MONTHLY_TAKE_HOME');

-- AlterTable
ALTER TABLE "requirements" ADD COLUMN     "salaryBasis" "RequirementSalaryBasis" NOT NULL DEFAULT 'MONTHLY_CTC',
ADD COLUMN     "showClientName" BOOLEAN NOT NULL DEFAULT false;
