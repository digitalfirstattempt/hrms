-- T-2312: the percent sourcing fee gets its own basis, apart from the recurring fee's `feeCtcBasis`.
-- Null = follow `feeCtcBasis`, so no existing amount changes.
CREATE TYPE "ClientSourcingFeeBasis" AS ENUM ('ANNUAL_CTC', 'MONTHLY_CTC', 'TAKE_HOME');

ALTER TABLE "clients" ADD COLUMN "sourcingFeeCtcBasis" "ClientSourcingFeeBasis";

-- A sourcing basis only makes sense with a percent sourcing fee.
ALTER TABLE "clients" ADD CONSTRAINT "clients_sourcing_basis_needs_percent_chk"
  CHECK ("sourcingFeeCtcBasis" IS NULL OR "sourcingFeeBasisPoints" IS NOT NULL);

ALTER TABLE "client_fee_edits" ADD COLUMN "fromSourcingFeeCtcBasis" "ClientSourcingFeeBasis",
  ADD COLUMN "toSourcingFeeCtcBasis" "ClientSourcingFeeBasis";
