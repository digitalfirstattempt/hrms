-- CreateEnum
CREATE TYPE "EmployeeType" AS ENUM ('FULL_TIME', 'INTERN');

-- CreateEnum
CREATE TYPE "PaymentFrequency" AS ENUM ('MONTHLY', 'WEEKLY');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "department" TEXT,
ADD COLUMN     "designation" TEXT,
ADD COLUMN     "employeeType" "EmployeeType" NOT NULL DEFAULT 'FULL_TIME',
ADD COLUMN     "joiningDate" DATE,
ADD COLUMN     "paymentFrequency" "PaymentFrequency" NOT NULL DEFAULT 'MONTHLY';

-- CreateIndex
CREATE INDEX "users_role_idx" ON "users"("role");

-- CreateIndex
CREATE INDEX "users_name_idx" ON "users"("name");
