-- CreateEnum
CREATE TYPE "SavedFilterTab" AS ENUM ('DROPOUTS', 'WORKLOAD', 'COMPARE');

-- CreateEnum
CREATE TYPE "SavedPeriod" AS ENUM ('THIS_MONTH', 'LAST_MONTH', 'LAST_7_DAYS', 'LAST_30_DAYS');

-- AlterTable
ALTER TABLE "saved_report_filters" ADD COLUMN     "people" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "period" "SavedPeriod",
ADD COLUMN     "tab" "SavedFilterTab";
