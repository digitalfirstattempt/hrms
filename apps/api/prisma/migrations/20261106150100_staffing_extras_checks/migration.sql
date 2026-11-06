-- Needs the enum value added in the previous migration, which must be committed first (T-906, D-388).
-- A STAFFING_EXTRA line keeps the cost and markup it was billed at; no other line has them (D-388).
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_extra_shape" CHECK (
  ("lineKind" = 'STAFFING_EXTRA' AND "costPaise" IS NOT NULL AND "costPaise" > 0 AND "markupBasisPoints" IS NOT NULL AND "markupBasisPoints" BETWEEN 0 AND 10000)
  OR ("lineKind" IS DISTINCT FROM 'STAFFING_EXTRA' AND "costPaise" IS NULL AND "markupBasisPoints" IS NULL)
);
