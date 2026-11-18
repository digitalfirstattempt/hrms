-- AlterTable
ALTER TABLE "joinings" ADD COLUMN     "rateFeeCtcBasis" "ClientFeeCtcBasis",
ADD COLUMN     "rateMonthlyTakeHomePaise" INTEGER;

ALTER TABLE "joinings" ADD CONSTRAINT "joinings_rate_take_home_positive" CHECK ("rateMonthlyTakeHomePaise" IS NULL OR "rateMonthlyTakeHomePaise" > 0);

-- A joining already at Joined keeps the basis and take-home it is priced on today (T-2111, D-2380): the snapshot is
-- read whenever `rateSnapshotAt` is set, so copy the live values once.
UPDATE "joinings" j
SET "rateFeeCtcBasis" = c."feeCtcBasis",
    "rateMonthlyTakeHomePaise" = j."monthlyTakeHomePaise"
FROM "submissions" s
JOIN "requirements" r ON r."id" = s."requirementId"
JOIN "clients" c ON c."id" = r."clientId"
WHERE s."id" = j."submissionId" AND j."rateSnapshotAt" IS NOT NULL;
