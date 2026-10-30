-- The statutory invoice number, one gapless series per financial year (T-512, D-097).
-- The new columns start nullable so the invoices that exist can be numbered, then become required.

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN "financialYear" TEXT,
ADD COLUMN "seq" INTEGER,
ADD COLUMN "number" TEXT;

-- CreateTable
CREATE TABLE "invoice_series" (
    "financialYear" TEXT NOT NULL,
    "lastSeq" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_series_pkey" PRIMARY KEY ("financialYear")
);

-- Backfill: each invoice joins the financial year of its invoice date (1 April to 31 March; the date has no
-- time, so no time zone applies) and is numbered per year in (invoiceDate, code) order.
WITH "dated" AS (
    SELECT "id", "invoiceDate", "code",
           CASE WHEN EXTRACT(MONTH FROM "invoiceDate") >= 4
                THEN EXTRACT(YEAR FROM "invoiceDate")::int
                ELSE EXTRACT(YEAR FROM "invoiceDate")::int - 1
           END AS "startYear"
    FROM "invoices"
), "numbered" AS (
    SELECT "id", "startYear",
           ROW_NUMBER() OVER (PARTITION BY "startYear" ORDER BY "invoiceDate", "code") AS "seq"
    FROM "dated"
)
UPDATE "invoices" SET
    "financialYear" = "numbered"."startYear" || '-' || LPAD((("numbered"."startYear" + 1) % 100)::text, 2, '0'),
    "seq" = "numbered"."seq",
    "number" = 'FA/' || LPAD(("numbered"."startYear" % 100)::text, 2, '0') || '-'
        || LPAD((("numbered"."startYear" + 1) % 100)::text, 2, '0') || '/' || LPAD("numbered"."seq"::text, 4, '0')
FROM "numbered"
WHERE "invoices"."id" = "numbered"."id";

-- The counter carries on after the last backfilled number of each year.
INSERT INTO "invoice_series" ("financialYear", "lastSeq", "updatedAt")
SELECT "financialYear", MAX("seq"), CURRENT_TIMESTAMP FROM "invoices" GROUP BY "financialYear";

-- AlterTable
ALTER TABLE "invoices" ALTER COLUMN "financialYear" SET NOT NULL,
ALTER COLUMN "seq" SET NOT NULL,
ALTER COLUMN "number" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "invoices_number_key" ON "invoices"("number");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_financialYear_seq_key" ON "invoices"("financialYear", "seq");

-- Checks (Prisma has no syntax for them). GST Rule 46: a serial number is at most 16 characters.
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_financial_year_format" CHECK ("financialYear" ~ '^[0-9]{4}-[0-9]{2}$');
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_seq_positive" CHECK ("seq" > 0);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_number_max_16" CHECK (char_length("number") <= 16);
ALTER TABLE "invoice_series" ADD CONSTRAINT "invoice_series_last_seq_positive" CHECK ("lastSeq" > 0);
