-- AlterTable
ALTER TABLE "client_billing_sites" ADD COLUMN     "rateBasisPoints" INTEGER,
ADD COLUMN     "ratePaise" INTEGER;

-- AlterTable
ALTER TABLE "client_site_billing_changes" ADD COLUMN     "fromRateBasisPoints" INTEGER,
ADD COLUMN     "fromRatePaise" INTEGER,
ADD COLUMN     "toRateBasisPoints" INTEGER,
ADD COLUMN     "toRatePaise" INTEGER;

-- T-2074, D-2231: a site rate is a positive per-head amount or a share of 0.01% to 100%, never both.
ALTER TABLE "client_billing_sites" ADD CONSTRAINT "client_billing_sites_rate_one" CHECK ("ratePaise" IS NULL OR "rateBasisPoints" IS NULL);
ALTER TABLE "client_billing_sites" ADD CONSTRAINT "client_billing_sites_rate_paise_positive" CHECK ("ratePaise" IS NULL OR "ratePaise" > 0);
ALTER TABLE "client_billing_sites" ADD CONSTRAINT "client_billing_sites_rate_bp_range" CHECK ("rateBasisPoints" IS NULL OR ("rateBasisPoints" BETWEEN 1 AND 10000));
