-- T-2336, D-22336: staffing invoices count in their own series, apart from placement invoices.

-- AlterTable
ALTER TABLE "invoice_series" ADD COLUMN "kind" "InvoiceKind" NOT NULL DEFAULT 'PLACEMENT';

-- The primary key now includes the kind
ALTER TABLE "invoice_series" DROP CONSTRAINT "invoice_series_pkey",
ADD CONSTRAINT "invoice_series_pkey" PRIMARY KEY ("agencyId", "financialYear", "kind");

-- Invoice serials are unique per agency, year and kind
DROP INDEX "invoices_agencyId_financialYear_seq_key";
CREATE UNIQUE INDEX "invoices_agencyId_financialYear_kind_seq_key" ON "invoices"("agencyId", "financialYear", "kind", "seq");

-- Seed each staffing counter at the highest serial a staffing invoice already holds, so a new number never repeats one.
INSERT INTO "invoice_series" ("agencyId", "financialYear", "kind", "lastSeq", "updatedAt")
SELECT "agencyId", "financialYear", 'STAFFING', MAX("seq"), CURRENT_TIMESTAMP
FROM "invoices"
WHERE "kind" = 'STAFFING'
GROUP BY "agencyId", "financialYear";
