-- AlterTable
ALTER TABLE "invoice_drafts" ADD COLUMN     "adjustments" JSONB,
ADD COLUMN     "billingMonth" TEXT,
ADD COLUMN     "extraIds" TEXT[],
ADD COLUMN     "kind" "InvoiceKind" NOT NULL DEFAULT 'PLACEMENT',
ADD COLUMN     "site" TEXT;

-- A placement draft bills candidates and has no month; a staffing draft bills a client's month and no candidates (T-1070, D-1134)
ALTER TABLE "invoice_drafts" DROP CONSTRAINT "invoice_drafts_lines_check";
ALTER TABLE "invoice_drafts" ADD CONSTRAINT "invoice_drafts_lines_check"
  CHECK (
    ("kind" = 'PLACEMENT' AND cardinality("joiningIds") + cardinality("submissionIds") > 0 AND "billingMonth" IS NULL)
    OR ("kind" = 'STAFFING' AND cardinality("joiningIds") + cardinality("submissionIds") = 0 AND "billingMonth" IS NOT NULL)
  );
