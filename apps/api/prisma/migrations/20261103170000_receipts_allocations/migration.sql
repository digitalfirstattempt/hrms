-- T-859 (F-126, D-243): a receipt is money a client paid; `payments` rows become its allocations to invoices.

-- CreateTable
CREATE TABLE "receipts" (
    "id" TEXT NOT NULL,
    "code" SERIAL NOT NULL,
    "clientId" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "allocatedPaise" INTEGER NOT NULL DEFAULT 0,
    "receivedOn" DATE NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "reference" TEXT,
    "notes" TEXT,
    "recordedById" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "voidReason" TEXT,
    "voidedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "receipts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "receipts_amount_positive" CHECK ("amountPaise" > 0),
    CONSTRAINT "receipts_allocated_within_amount" CHECK ("allocatedPaise" >= 0 AND "allocatedPaise" <= "amountPaise"),
    CONSTRAINT "receipts_void_together" CHECK (
      ("archivedAt" IS NULL AND "voidReason" IS NULL AND "voidedById" IS NULL)
      OR ("archivedAt" IS NOT NULL AND "voidReason" IS NOT NULL AND "voidedById" IS NOT NULL)
    )
);

-- CreateIndex
CREATE UNIQUE INDEX "receipts_code_key" ON "receipts"("code");
CREATE INDEX "receipts_clientId_idx" ON "receipts"("clientId");
CREATE INDEX "receipts_receivedOn_idx" ON "receipts"("receivedOn");
CREATE INDEX "receipts_recordedById_idx" ON "receipts"("recordedById");
CREATE INDEX "receipts_voidedById_idx" ON "receipts"("voidedById");

-- AddForeignKey
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Each existing payment becomes a receipt (same id, same cash, date, method, reference, recorder) with one
-- full allocation, in code order so PMT-n and RCT-n line up. A reversed payment's receipt is voided with
-- the reversal's reason and person (a reversed payment with no reversal row gets a stock reason and its
-- recorder, so the void CHECK holds): its cash is not a balance to allocate. No payment row changes amount,
-- TDS or status, so every total (collected, TDS, `invoices.settledPaise`) stays as it was.
INSERT INTO "receipts" ("id", "clientId", "amountPaise", "allocatedPaise", "receivedOn", "method", "reference", "notes",
  "recordedById", "archivedAt", "voidReason", "voidedById", "createdAt", "updatedAt")
SELECT p."id", i."clientId", p."amountPaise",
  CASE WHEN p."archivedAt" IS NULL THEN p."amountPaise" ELSE 0 END, p."receivedOn", p."method", p."reference", p."notes",
  p."recordedById", p."archivedAt",
  CASE WHEN p."archivedAt" IS NULL THEN NULL ELSE COALESCE(r."reason", 'Reversed before receipts') END,
  CASE WHEN p."archivedAt" IS NULL THEN NULL ELSE COALESCE(r."reversedById", p."recordedById") END,
  p."createdAt", p."updatedAt"
FROM "payments" p
JOIN "invoices" i ON i."id" = p."invoiceId"
LEFT JOIN "payment_reversals" r ON r."paymentId" = p."id"
ORDER BY p."code";

-- AlterTable
ALTER TABLE "payments" ADD COLUMN "receiptId" TEXT;
UPDATE "payments" SET "receiptId" = "id";
ALTER TABLE "payments" ALTER COLUMN "receiptId" SET NOT NULL;

-- CreateIndex
CREATE INDEX "payments_receiptId_idx" ON "payments"("receiptId");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "receipts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
