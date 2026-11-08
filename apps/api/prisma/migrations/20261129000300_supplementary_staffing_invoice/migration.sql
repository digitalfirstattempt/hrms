-- T-1203 (D-1143): a supplementary staffing invoice bills only amounts approved after the month was invoiced.
-- It is outside the one-live-invoice-per-month index, so a month may carry several.
ALTER TABLE "invoices" ADD COLUMN "supplementary" BOOLEAN NOT NULL DEFAULT false;

DROP INDEX "invoices_clientId_billingMonth_siteKey_key";

CREATE UNIQUE INDEX "invoices_clientId_billingMonth_siteKey_key" ON "invoices"("clientId", "billingMonth", "siteKey") WHERE ("kind" = 'STAFFING' AND "status" = 'ISSUED' AND NOT "supplementary");
