-- CreateEnum
CREATE TYPE "InvoiceEmailKind" AS ENUM ('INVOICE', 'REMINDER');

-- CreateEnum
CREATE TYPE "InvoiceEmailStatus" AS ENUM ('SENT', 'FAILED');

-- CreateTable
CREATE TABLE "invoice_emails" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "kind" "InvoiceEmailKind" NOT NULL,
    "toEmail" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "status" "InvoiceEmailStatus" NOT NULL,
    "error" TEXT,
    "providerMessageId" TEXT,
    "sentById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_emails_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "invoice_emails_invoiceId_createdAt_idx" ON "invoice_emails"("invoiceId", "createdAt");

-- CreateIndex
CREATE INDEX "invoice_emails_sentById_idx" ON "invoice_emails"("sentById");

-- AddForeignKey
ALTER TABLE "invoice_emails" ADD CONSTRAINT "invoice_emails_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_emails" ADD CONSTRAINT "invoice_emails_sentById_fkey" FOREIGN KEY ("sentById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
