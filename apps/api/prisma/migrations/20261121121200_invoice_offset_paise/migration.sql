-- T-1212 (D-946): the share of an invoice's settledPaise that came from credit notes and approved write-offs,
-- so "the client paid" can be compared with the total in a query. Additive; backfilled from the existing rows.
ALTER TABLE "invoices" ADD COLUMN "offsetPaise" INTEGER NOT NULL DEFAULT 0;

UPDATE "invoices" i SET "offsetPaise" = LEAST(i."settledPaise",
  COALESCE((SELECT SUM(n."totalPaise") FROM "invoice_notes" n WHERE n."invoiceId" = i."id" AND n."kind" = 'CREDIT'), 0)
  + COALESCE((SELECT SUM(w."amountPaise") FROM "invoice_write_offs" w WHERE w."invoiceId" = i."id" AND w."status" = 'APPROVED'), 0));

ALTER TABLE "invoices" ADD CONSTRAINT "invoices_offset_range_check" CHECK ("offsetPaise" >= 0 AND "offsetPaise" <= "settledPaise");
