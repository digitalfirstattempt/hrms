-- CreateEnum
CREATE TYPE "StaffingFeeBase" AS ENUM ('GROSS_PAY', 'EMPLOYER_COST');

-- AlterEnum
ALTER TYPE "ClientCommercialModel" ADD VALUE 'PER_HEAD';
ALTER TYPE "ClientCommercialModel" ADD VALUE 'RETAINER';
ALTER TYPE "ClientCommercialModel" ADD VALUE 'MARKUP';
ALTER TYPE "ClientCommercialModel" ADD VALUE 'COST_PLUS';

-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "feeBase" "StaffingFeeBase";

-- AlterTable
ALTER TABLE "client_commercial_snapshots" ADD COLUMN     "feeBase" "StaffingFeeBase";

-- The terms must hold together (T-893, D-267; staffing models T-894, D-306); the API checks the same
-- rules with `commercialTermsError`. The model is compared as text: a value added to an enum cannot be
-- used in the transaction that adds it.
ALTER TABLE "clients" DROP CONSTRAINT "clients_commercial_terms";
ALTER TABLE "clients" ADD CONSTRAINT "clients_commercial_terms" CHECK (
  ("feeBasisPoints" IS NULL OR "feeBasisPoints" BETWEEN 1 AND 10000)
  AND ("minFeePaise" IS NULL OR "minFeePaise" >= 0)
  AND ("commercialModel"::text IN ('SLAB', 'MILESTONE') OR "feeRules" IS NULL)
  AND (("commercialModel"::text IN ('PERCENT_OF_CTC', 'MARKUP', 'COST_PLUS')) = ("feeBasisPoints" IS NOT NULL))
  AND (("commercialModel"::text IN ('MARKUP', 'COST_PLUS')) = ("feeBase" IS NOT NULL))
  AND ("commercialModel"::text NOT IN ('PER_HEAD', 'RETAINER') OR "feePaise" > 0)
  AND ("commercialModel"::text IN ('PERCENT_OF_CTC', 'SLAB') OR "minFeePaise" IS NULL)
);
