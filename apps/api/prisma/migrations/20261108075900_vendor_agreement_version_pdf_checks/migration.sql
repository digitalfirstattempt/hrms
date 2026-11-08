-- The signed PDF of an agreement version is all or nothing (T-1006, D-961).
ALTER TABLE "vendor_commercial_agreements" ADD CONSTRAINT "vendor_commercial_agreements_pdf_complete" CHECK (
  ("pdfKey" IS NULL) = ("pdfFileName" IS NULL) AND ("pdfKey" IS NULL) = ("pdfMimeType" IS NULL)
  AND ("pdfKey" IS NULL) = ("pdfSizeBytes" IS NULL) AND ("pdfKey" IS NULL) = ("pdfUploadedAt" IS NULL)
);
