-- T-2066 (D-2202): an agreement version may carry a PDF, given when it is published.
ALTER TABLE "vendor_agreement_terms"
  ADD COLUMN "pdfKey" TEXT,
  ADD COLUMN "pdfFileName" TEXT,
  ADD COLUMN "pdfMimeType" TEXT,
  ADD COLUMN "pdfSizeBytes" INTEGER;

-- All or nothing.
ALTER TABLE "vendor_agreement_terms" ADD CONSTRAINT "vendor_agreement_terms_pdf_complete" CHECK (
  ("pdfKey" IS NULL) = ("pdfFileName" IS NULL) AND ("pdfKey" IS NULL) = ("pdfMimeType" IS NULL)
  AND ("pdfKey" IS NULL) = ("pdfSizeBytes" IS NULL)
);
