-- AlterTable
ALTER TABLE "invoice_lines" ADD COLUMN     "pureAgent" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "invoice_notes" ADD COLUMN     "exemptPaise" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "exemptPaise" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "staffing_extras" ADD COLUMN     "pureAgent" BOOLEAN NOT NULL DEFAULT false;

-- A pure-agent amount is a reimbursement billed at cost (T-1200, D-1135); an exempt part never passes its subtotal.
ALTER TABLE "staffing_extras" ADD CONSTRAINT "staffing_extras_pure_agent_check"
  CHECK (NOT "pureAgent" OR ("kind" = 'REIMBURSEMENT' AND "treatment" = 'PASS_THROUGH'));
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_exempt_check"
  CHECK ("exemptPaise" >= 0 AND "exemptPaise" <= "subtotalPaise");
ALTER TABLE "invoice_notes" ADD CONSTRAINT "invoice_notes_exempt_check"
  CHECK ("exemptPaise" >= 0 AND "exemptPaise" <= "subtotalPaise");
