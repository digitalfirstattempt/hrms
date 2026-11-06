
-- CreateEnum
CREATE TYPE "SiteBillingMode" AS ENUM ('CONSOLIDATED', 'PER_SITE');

-- CreateEnum
CREATE TYPE "SiteBillingAction" AS ENUM ('MODE_SET', 'SITE_SET', 'SITE_REMOVED');

-- DropIndex
DROP INDEX "invoices_clientId_billingMonth_key";

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "costCentre" TEXT,
ADD COLUMN     "site" TEXT,
ADD COLUMN     "siteKey" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "client_site_billing" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "mode" "SiteBillingMode" NOT NULL,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_site_billing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_billing_sites" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "site" TEXT NOT NULL,
    "siteKey" TEXT NOT NULL,
    "costCentre" TEXT,
    "gstin" TEXT,
    "address" TEXT,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_billing_sites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_site_billing_changes" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "action" "SiteBillingAction" NOT NULL,
    "fromMode" "SiteBillingMode",
    "toMode" "SiteBillingMode",
    "site" TEXT,
    "fromCostCentre" TEXT,
    "toCostCentre" TEXT,
    "fromGstin" TEXT,
    "toGstin" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_site_billing_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "client_site_billing_clientId_key" ON "client_site_billing"("clientId");

-- CreateIndex
CREATE INDEX "client_site_billing_updatedById_idx" ON "client_site_billing"("updatedById");

-- CreateIndex
CREATE INDEX "client_billing_sites_updatedById_idx" ON "client_billing_sites"("updatedById");

-- CreateIndex
CREATE UNIQUE INDEX "client_billing_sites_clientId_siteKey_key" ON "client_billing_sites"("clientId", "siteKey");

-- CreateIndex
CREATE INDEX "client_site_billing_changes_clientId_createdAt_idx" ON "client_site_billing_changes"("clientId", "createdAt");

-- CreateIndex
CREATE INDEX "client_site_billing_changes_changedById_idx" ON "client_site_billing_changes"("changedById");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_clientId_billingMonth_siteKey_key" ON "invoices"("clientId", "billingMonth", "siteKey") WHERE ("kind" = 'STAFFING' AND "status" = 'ISSUED');

-- AddForeignKey
ALTER TABLE "client_site_billing" ADD CONSTRAINT "client_site_billing_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_site_billing" ADD CONSTRAINT "client_site_billing_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_billing_sites" ADD CONSTRAINT "client_billing_sites_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_billing_sites" ADD CONSTRAINT "client_billing_sites_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_site_billing_changes" ADD CONSTRAINT "client_site_billing_changes_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_site_billing_changes" ADD CONSTRAINT "client_site_billing_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Site billing (T-910, D-405). A site invoice names its site: `site` is set exactly when `siteKey` is not '' (the one
-- invoice for every site has neither), only a staffing invoice has either, and a cost centre belongs to a site.
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_site_shape" CHECK (
  (("siteKey" = '') = ("site" IS NULL))
  AND ("site" IS NULL OR "kind" = 'STAFFING')
  AND ("costCentre" IS NULL OR "site" IS NOT NULL)
  AND ("costCentre" IS NULL OR char_length("costCentre") BETWEEN 1 AND 40)
);

-- A site's own details: a real key, a short cost centre, a GSTIN shaped as the client's is, a bounded address.
ALTER TABLE "client_billing_sites" ADD CONSTRAINT "client_billing_sites_shape" CHECK (
  "siteKey" <> '' AND char_length("site") BETWEEN 1 AND 120
  AND ("costCentre" IS NULL OR char_length("costCentre") BETWEEN 1 AND 40)
  AND ("gstin" IS NULL OR "gstin" ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$')
  AND ("address" IS NULL OR char_length("address") BETWEEN 1 AND 500)
);

-- A change row says what it changed: a mode step has modes, a site step has the site.
ALTER TABLE "client_site_billing_changes" ADD CONSTRAINT "client_site_billing_changes_shape" CHECK (
  ("action" = 'MODE_SET' AND "toMode" IS NOT NULL AND "site" IS NULL)
  OR ("action" IN ('SITE_SET', 'SITE_REMOVED') AND "site" IS NOT NULL AND "toMode" IS NULL AND "fromMode" IS NULL)
);
