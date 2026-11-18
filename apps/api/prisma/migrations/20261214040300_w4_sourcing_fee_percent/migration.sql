-- AlterTable
ALTER TABLE "client_fee_edits" ADD COLUMN     "fromSourcingFeeBasisPoints" INTEGER,
ADD COLUMN     "toSourcingFeeBasisPoints" INTEGER;

-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "sourcingFeeBasisPoints" INTEGER;

-- A percent sourcing fee is 0.01% to 100% of the annual CTC; a client has a flat or a percent sourcing fee, never both (T-2053, D-2132).
ALTER TABLE "clients" ADD CONSTRAINT "clients_sourcing_fee_basis_points_range" CHECK ("sourcingFeeBasisPoints" IS NULL OR "sourcingFeeBasisPoints" BETWEEN 1 AND 10000);
ALTER TABLE "clients" ADD CONSTRAINT "clients_sourcing_fee_one_kind" CHECK ("sourcingFeePaise" IS NULL OR "sourcingFeeBasisPoints" IS NULL);
