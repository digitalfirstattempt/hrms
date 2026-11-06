-- CreateEnum
CREATE TYPE "InvoiceKind" AS ENUM ('PLACEMENT', 'STAFFING');

-- CreateEnum
CREATE TYPE "InvoiceLineKind" AS ENUM ('STAFFING_COST', 'STAFFING_FEE', 'ADJUSTMENT');

-- AlterTable
ALTER TABLE "invoice_lines" ADD COLUMN     "headcount" INTEGER,
ADD COLUMN     "lineKind" "InvoiceLineKind",
ADD COLUMN     "site" TEXT;

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "billingMonth" DATE,
ADD COLUMN     "feeRevisionId" TEXT,
ADD COLUMN     "kind" "InvoiceKind" NOT NULL DEFAULT 'PLACEMENT',
ADD COLUMN     "staffingBasis" JSONB;

-- CreateIndex
CREATE UNIQUE INDEX "invoices_clientId_billingMonth_key" ON "invoices"("clientId", "billingMonth") WHERE ("kind" = 'STAFFING' AND "status" = 'ISSUED');


-- A staffing invoice (T-901, D-348) bills one month: `billingMonth` is set exactly when `kind` is STAFFING, and is a first of the month.
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_staffing_month" CHECK (
  ("kind" = 'STAFFING') = ("billingMonth" IS NOT NULL)
  AND ("billingMonth" IS NULL OR EXTRACT(DAY FROM "billingMonth") = 1)
);

-- A line is a joining line, a selection line or (new) a staffing line that names its `lineKind`.
ALTER TABLE "invoice_lines" DROP CONSTRAINT "invoice_lines_joining_xor_selection";
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_joining_xor_selection" CHECK (
  ("lineKind" IS NULL AND "joiningId" IS NOT NULL AND "joiningDate" IS NOT NULL AND "submissionId" IS NULL AND "selectedOn" IS NULL)
  OR ("lineKind" IS NULL AND "joiningId" IS NULL AND "joiningDate" IS NULL AND "submissionId" IS NOT NULL AND "selectedOn" IS NOT NULL)
  OR ("lineKind" IS NOT NULL AND "joiningId" IS NULL AND "joiningDate" IS NULL AND "submissionId" IS NULL AND "selectedOn" IS NULL)
);

-- Fees stay above zero; an adjustment may be negative but never zero.
ALTER TABLE "invoice_lines" DROP CONSTRAINT "invoice_lines_fee_positive";
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_fee_positive" CHECK (
  "feePaise" > 0 OR ("lineKind" = 'ADJUSTMENT' AND "feePaise" <> 0)
);
