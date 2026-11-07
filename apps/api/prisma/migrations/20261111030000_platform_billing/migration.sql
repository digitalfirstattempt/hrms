-- CreateEnum
CREATE TYPE "PlatformInvoiceStatus" AS ENUM ('ISSUED', 'VOID');

-- CreateEnum
CREATE TYPE "PlatformTransactionKind" AS ENUM ('INVOICE_ISSUED', 'INVOICE_VOIDED', 'PAYMENT_RECORDED', 'PAYMENT_REVERSED');

-- AlterTable
ALTER TABLE "agencies" ADD COLUMN     "billingAddress" TEXT,
ADD COLUMN     "billingGstin" TEXT,
ADD COLUMN     "billingName" TEXT;

-- CreateTable
CREATE TABLE "platform_invoices" (
    "id" TEXT NOT NULL,
    "code" SERIAL NOT NULL,
    "financialYear" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "number" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "planName" TEXT NOT NULL,
    "interval" "BillingInterval" NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "invoiceDate" DATE NOT NULL,
    "dueDate" DATE NOT NULL,
    "sellerName" TEXT NOT NULL,
    "sellerGstin" TEXT NOT NULL,
    "sellerAddress" TEXT,
    "sellerPan" TEXT,
    "sacCode" TEXT,
    "placeOfSupply" TEXT NOT NULL,
    "buyerName" TEXT NOT NULL,
    "buyerGstin" TEXT,
    "buyerAddress" TEXT,
    "interState" BOOLEAN NOT NULL,
    "subtotalPaise" INTEGER NOT NULL,
    "gstRatePercent" INTEGER NOT NULL,
    "cgstPaise" INTEGER NOT NULL,
    "sgstPaise" INTEGER NOT NULL,
    "igstPaise" INTEGER NOT NULL,
    "totalPaise" INTEGER NOT NULL,
    "totalInWords" TEXT NOT NULL,
    "status" "PlatformInvoiceStatus" NOT NULL DEFAULT 'ISSUED',
    "issuedById" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_invoice_series" (
    "financialYear" TEXT NOT NULL,
    "lastSeq" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_invoice_series_pkey" PRIMARY KEY ("financialYear")
);

-- CreateTable
CREATE TABLE "platform_payments" (
    "id" TEXT NOT NULL,
    "code" SERIAL NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "receivedOn" DATE NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "reference" TEXT,
    "notes" TEXT,
    "recordedById" TEXT NOT NULL,
    "reversedAt" TIMESTAMP(3),
    "reversedById" TEXT,
    "reversalReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_transactions" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "kind" "PlatformTransactionKind" NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "paymentId" TEXT,
    "amountPaise" INTEGER NOT NULL,
    "note" TEXT,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "platform_invoices_code_key" ON "platform_invoices"("code");

-- CreateIndex
CREATE UNIQUE INDEX "platform_invoices_number_key" ON "platform_invoices"("number");

-- CreateIndex
CREATE INDEX "platform_invoices_agencyId_createdAt_idx" ON "platform_invoices"("agencyId", "createdAt");

-- CreateIndex
CREATE INDEX "platform_invoices_subscriptionId_idx" ON "platform_invoices"("subscriptionId");

-- CreateIndex
CREATE INDEX "platform_invoices_issuedById_idx" ON "platform_invoices"("issuedById");

-- CreateIndex
CREATE INDEX "platform_invoices_voidedById_idx" ON "platform_invoices"("voidedById");

-- CreateIndex
CREATE UNIQUE INDEX "platform_invoices_financialYear_seq_key" ON "platform_invoices"("financialYear", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "platform_payments_code_key" ON "platform_payments"("code");

-- CreateIndex
CREATE INDEX "platform_payments_invoiceId_idx" ON "platform_payments"("invoiceId");

-- CreateIndex
CREATE INDEX "platform_payments_agencyId_createdAt_idx" ON "platform_payments"("agencyId", "createdAt");

-- CreateIndex
CREATE INDEX "platform_payments_recordedById_idx" ON "platform_payments"("recordedById");

-- CreateIndex
CREATE INDEX "platform_payments_reversedById_idx" ON "platform_payments"("reversedById");

-- CreateIndex
CREATE INDEX "platform_transactions_agencyId_createdAt_idx" ON "platform_transactions"("agencyId", "createdAt");

-- CreateIndex
CREATE INDEX "platform_transactions_invoiceId_idx" ON "platform_transactions"("invoiceId");

-- CreateIndex
CREATE INDEX "platform_transactions_paymentId_idx" ON "platform_transactions"("paymentId");

-- CreateIndex
CREATE INDEX "platform_transactions_actorId_idx" ON "platform_transactions"("actorId");

-- AddForeignKey
ALTER TABLE "platform_invoices" ADD CONSTRAINT "platform_invoices_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_invoices" ADD CONSTRAINT "platform_invoices_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "agency_subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_invoices" ADD CONSTRAINT "platform_invoices_issuedById_fkey" FOREIGN KEY ("issuedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_invoices" ADD CONSTRAINT "platform_invoices_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_payments" ADD CONSTRAINT "platform_payments_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "platform_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_payments" ADD CONSTRAINT "platform_payments_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_payments" ADD CONSTRAINT "platform_payments_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_payments" ADD CONSTRAINT "platform_payments_reversedById_fkey" FOREIGN KEY ("reversedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_transactions" ADD CONSTRAINT "platform_transactions_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_transactions" ADD CONSTRAINT "platform_transactions_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "platform_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_transactions" ADD CONSTRAINT "platform_transactions_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "platform_payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_transactions" ADD CONSTRAINT "platform_transactions_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- One live invoice per agency and subscription period; a void one frees the period.
CREATE UNIQUE INDEX "platform_invoices_live_period_key" ON "platform_invoices"("agencyId", "periodStart", "periodEnd") WHERE "status" = 'ISSUED';

-- Money is integer paise, never negative; the tax adds up; the statutory number fits GST Rule 46.
ALTER TABLE "platform_invoices" ADD CONSTRAINT "platform_invoices_amounts_check" CHECK ("subtotalPaise" >= 0 AND "cgstPaise" >= 0 AND "sgstPaise" >= 0 AND "igstPaise" >= 0 AND "totalPaise" = "subtotalPaise" + "cgstPaise" + "sgstPaise" + "igstPaise");
ALTER TABLE "platform_invoices" ADD CONSTRAINT "platform_invoices_number_length_check" CHECK (char_length("number") <= 16);
ALTER TABLE "platform_invoices" ADD CONSTRAINT "platform_invoices_period_check" CHECK ("periodEnd" > "periodStart");
ALTER TABLE "platform_invoices" ADD CONSTRAINT "platform_invoices_void_check" CHECK (("status" = 'VOID') = ("voidedAt" IS NOT NULL));
ALTER TABLE "platform_invoice_series" ADD CONSTRAINT "platform_invoice_series_seq_check" CHECK ("lastSeq" > 0);
ALTER TABLE "platform_payments" ADD CONSTRAINT "platform_payments_amount_check" CHECK ("amountPaise" > 0);
ALTER TABLE "platform_payments" ADD CONSTRAINT "platform_payments_reversal_check" CHECK (("reversedAt" IS NULL) = ("reversedById" IS NULL));
ALTER TABLE "platform_transactions" ADD CONSTRAINT "platform_transactions_amount_check" CHECK ("amountPaise" >= 0);
