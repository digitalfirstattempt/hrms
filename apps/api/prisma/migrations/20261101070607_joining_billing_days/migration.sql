-- AlterTable
ALTER TABLE "joinings" ADD COLUMN     "billingDays" INTEGER NOT NULL DEFAULT 0;

-- Existing placements keep the days their client has now (T-802): the same maturity the billable list showed.
UPDATE "joinings" j
SET "billingDays" = COALESCE(c."billingDays", 0)
FROM "submissions" s
JOIN "requirements" r ON r."id" = s."requirementId"
JOIN "clients" c ON c."id" = r."clientId"
WHERE s."id" = j."submissionId";

ALTER TABLE "joinings" ADD CONSTRAINT "joinings_billing_days_nonnegative" CHECK ("billingDays" >= 0);
