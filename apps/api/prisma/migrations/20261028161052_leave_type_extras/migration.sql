-- AlterTable
ALTER TABLE "leave_types" ADD COLUMN     "appliesToEmployeeTypes" "EmployeeType"[] DEFAULT ARRAY[]::"EmployeeType"[],
ADD COLUMN     "carryForwardDays" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "prorateFirstYear" BOOLEAN NOT NULL DEFAULT false;
