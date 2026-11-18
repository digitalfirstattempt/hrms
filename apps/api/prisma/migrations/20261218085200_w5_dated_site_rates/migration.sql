-- AlterTable
ALTER TABLE "client_billing_sites" ADD COLUMN     "rateFrom" DATE;

-- AlterTable
ALTER TABLE "client_site_billing_changes" ADD COLUMN     "fromRateFrom" DATE,
ADD COLUMN     "toRateFrom" DATE;

-- CreateTable
CREATE TABLE "client_site_rates" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "siteKey" TEXT NOT NULL,
    "fromMonth" DATE,
    "ratePaise" INTEGER,
    "rateBasisPoints" INTEGER,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_site_rates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_site_rates_createdById_idx" ON "client_site_rates"("createdById");

-- CreateIndex
CREATE UNIQUE INDEX "client_site_rates_clientId_siteKey_fromMonth_key" ON "client_site_rates"("clientId", "siteKey", "fromMonth");

-- AddForeignKey
ALTER TABLE "client_site_rates" ADD CONSTRAINT "client_site_rates_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_site_rates" ADD CONSTRAINT "client_site_rates_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A site rate starts on the first day of a month (T-2111, D-2381).
ALTER TABLE "client_billing_sites" ADD CONSTRAINT "client_billing_sites_rate_from_month" CHECK ("rateFrom" IS NULL OR EXTRACT(DAY FROM "rateFrom") = 1);
ALTER TABLE "client_site_rates" ADD CONSTRAINT "client_site_rates_from_month" CHECK ("fromMonth" IS NULL OR EXTRACT(DAY FROM "fromMonth") = 1);
ALTER TABLE "client_site_rates" ADD CONSTRAINT "client_site_rates_rate_one" CHECK ("ratePaise" IS NULL OR "rateBasisPoints" IS NULL);
ALTER TABLE "client_site_rates" ADD CONSTRAINT "client_site_rates_rate_paise_positive" CHECK ("ratePaise" IS NULL OR "ratePaise" > 0);
ALTER TABLE "client_site_rates" ADD CONSTRAINT "client_site_rates_rate_bp_range" CHECK ("rateBasisPoints" IS NULL OR ("rateBasisPoints" BETWEEN 1 AND 10000));
