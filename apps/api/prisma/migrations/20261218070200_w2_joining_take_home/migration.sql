-- AlterTable
ALTER TABLE "joinings" ADD COLUMN     "monthlyTakeHomePaise" INTEGER;

-- T-1797, D-2230: the offered monthly take-home is a positive amount when known.
ALTER TABLE "joinings" ADD CONSTRAINT "joinings_monthly_take_home_positive" CHECK ("monthlyTakeHomePaise" IS NULL OR "monthlyTakeHomePaise" > 0);
