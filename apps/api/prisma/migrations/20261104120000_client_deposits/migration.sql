-- CreateEnum
CREATE TYPE "ClientDepositKind" AS ENUM ('SECURITY_DEPOSIT', 'ADVANCE');

-- CreateEnum
CREATE TYPE "ClientDepositStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "ClientDepositEntryKind" AS ENUM ('RECEIVED', 'OFFSET', 'REFUND', 'FORFEIT', 'REVERSAL');

-- CreateTable
CREATE TABLE "client_deposits" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "agreementId" TEXT,
    "kind" "ClientDepositKind" NOT NULL,
    "title" TEXT NOT NULL,
    "status" "ClientDepositStatus" NOT NULL DEFAULT 'OPEN',
    "openedById" TEXT NOT NULL,
    "closedById" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_deposits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_deposit_entries" (
    "id" TEXT NOT NULL,
    "depositId" TEXT NOT NULL,
    "kind" "ClientDepositEntryKind" NOT NULL,
    "deltaPaise" INTEGER NOT NULL,
    "occurredOn" DATE NOT NULL,
    "invoiceId" TEXT,
    "reversesId" TEXT,
    "method" "PaymentMethod",
    "reference" TEXT,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_deposit_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_deposits_clientId_createdAt_idx" ON "client_deposits"("clientId", "createdAt");

-- CreateIndex
CREATE INDEX "client_deposits_agreementId_idx" ON "client_deposits"("agreementId");

-- CreateIndex
CREATE INDEX "client_deposits_status_createdAt_idx" ON "client_deposits"("status", "createdAt");

-- CreateIndex
CREATE INDEX "client_deposits_openedById_idx" ON "client_deposits"("openedById");

-- CreateIndex
CREATE INDEX "client_deposits_closedById_idx" ON "client_deposits"("closedById");

-- CreateIndex
CREATE INDEX "client_deposit_entries_depositId_createdAt_idx" ON "client_deposit_entries"("depositId", "createdAt");

-- CreateIndex
CREATE INDEX "client_deposit_entries_invoiceId_idx" ON "client_deposit_entries"("invoiceId");

-- CreateIndex
CREATE INDEX "client_deposit_entries_createdById_idx" ON "client_deposit_entries"("createdById");

-- CreateIndex
CREATE UNIQUE INDEX "client_deposit_entries_reversesId_key" ON "client_deposit_entries"("reversesId");



-- AddForeignKey
ALTER TABLE "client_deposits" ADD CONSTRAINT "client_deposits_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_deposits" ADD CONSTRAINT "client_deposits_agreementId_fkey" FOREIGN KEY ("agreementId") REFERENCES "client_agreements"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_deposits" ADD CONSTRAINT "client_deposits_openedById_fkey" FOREIGN KEY ("openedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_deposits" ADD CONSTRAINT "client_deposits_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_deposit_entries" ADD CONSTRAINT "client_deposit_entries_depositId_fkey" FOREIGN KEY ("depositId") REFERENCES "client_deposits"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_deposit_entries" ADD CONSTRAINT "client_deposit_entries_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_deposit_entries" ADD CONSTRAINT "client_deposit_entries_reversesId_fkey" FOREIGN KEY ("reversesId") REFERENCES "client_deposit_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_deposit_entries" ADD CONSTRAINT "client_deposit_entries_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- T-907, D-313: the ledger is append-only and its signs follow the kind.
ALTER TABLE "client_deposits"
  ADD CONSTRAINT "client_deposits_closed_check"
  CHECK (("status" = 'OPEN' AND "closedAt" IS NULL AND "closedById" IS NULL)
      OR ("status" = 'CLOSED' AND "closedAt" IS NOT NULL AND "closedById" IS NOT NULL));

ALTER TABLE "client_deposit_entries"
  ADD CONSTRAINT "client_deposit_entries_delta_check"
  CHECK (("kind" = 'RECEIVED' AND "deltaPaise" > 0)
      OR ("kind" IN ('OFFSET', 'REFUND', 'FORFEIT') AND "deltaPaise" < 0)
      OR ("kind" = 'REVERSAL' AND "deltaPaise" <> 0)),
  ADD CONSTRAINT "client_deposit_entries_links_check"
  CHECK (("kind" <> 'OFFSET' OR "invoiceId" IS NOT NULL)
     AND ("kind" IN ('OFFSET', 'REVERSAL') OR "invoiceId" IS NULL)),
  ADD CONSTRAINT "client_deposit_entries_reverses_check"
  CHECK (("kind" = 'REVERSAL') = ("reversesId" IS NOT NULL));

CREATE FUNCTION "client_deposit_entries_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'client_deposit_entries is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "client_deposit_entries_append_only"
  BEFORE UPDATE OR DELETE ON "client_deposit_entries"
  FOR EACH ROW EXECUTE FUNCTION "client_deposit_entries_append_only"();
