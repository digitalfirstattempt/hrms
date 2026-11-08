-- AlterTable
ALTER TABLE "client_billing_minimum_changes" ADD COLUMN     "fromMinQuarterlyPaise" INTEGER,
ADD COLUMN     "toMinQuarterlyPaise" INTEGER;

-- AlterTable
ALTER TABLE "client_billing_minimums" ADD COLUMN     "minQuarterlyPaise" INTEGER;
