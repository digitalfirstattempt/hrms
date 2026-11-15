-- AlterTable
ALTER TABLE "joinings" ADD COLUMN     "rateFeePaise" INTEGER,
ADD COLUMN     "rateFeePercentBp" INTEGER,
ADD COLUMN     "rateReplacementDays" INTEGER,
ADD COLUMN     "rateSnapshotAt" TIMESTAMP(3);
