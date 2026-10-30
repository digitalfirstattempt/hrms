-- CreateEnum
CREATE TYPE "VendorPayoutKind" AS ENUM ('PERCENT_OF_CTC', 'FLAT');

-- CreateEnum
CREATE TYPE "VendorPayoutStatus" AS ENUM ('DUE', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "VendorPayoutEventKind" AS ENUM ('CREATED', 'PAID', 'REVERSED', 'CANCELLED');

-- AlterTable
ALTER TABLE "joinings" ADD COLUMN     "annualCtcPaise" INTEGER;

-- AlterTable
ALTER TABLE "vendors" ADD COLUMN     "payoutBasisPoints" INTEGER,
ADD COLUMN     "payoutDays" INTEGER,
ADD COLUMN     "payoutFlatPaise" INTEGER,
ADD COLUMN     "payoutKind" "VendorPayoutKind";

-- CreateTable
CREATE TABLE "vendor_payouts" (
    "id" TEXT NOT NULL,
    "code" SERIAL NOT NULL,
    "vendorId" TEXT NOT NULL,
    "joiningId" TEXT NOT NULL,
    "kind" "VendorPayoutKind" NOT NULL,
    "basisPoints" INTEGER,
    "flatPaise" INTEGER,
    "ctcPaise" INTEGER,
    "amountPaise" INTEGER NOT NULL,
    "dueOn" DATE NOT NULL,
    "status" "VendorPayoutStatus" NOT NULL DEFAULT 'DUE',
    "paidOn" DATE,
    "method" "PaymentMethod",
    "reference" TEXT,
    "tdsPaise" INTEGER,
    "vendorInvoiceNo" TEXT,
    "paidById" TEXT,
    "cancelledReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_payouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_payout_events" (
    "id" TEXT NOT NULL,
    "payoutId" TEXT NOT NULL,
    "kind" "VendorPayoutEventKind" NOT NULL,
    "fromStatus" "VendorPayoutStatus",
    "toStatus" "VendorPayoutStatus" NOT NULL,
    "note" TEXT,
    "byId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_payout_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "vendor_payouts_code_key" ON "vendor_payouts"("code");

-- CreateIndex
CREATE INDEX "vendor_payouts_vendorId_status_idx" ON "vendor_payouts"("vendorId", "status");

-- CreateIndex
CREATE INDEX "vendor_payouts_joiningId_idx" ON "vendor_payouts"("joiningId");

-- CreateIndex
CREATE INDEX "vendor_payouts_dueOn_idx" ON "vendor_payouts"("dueOn");

-- CreateIndex
CREATE INDEX "vendor_payouts_paidById_idx" ON "vendor_payouts"("paidById");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_payouts_joiningId_key" ON "vendor_payouts"("joiningId") WHERE ("status" <> 'CANCELLED');

-- CreateIndex
CREATE INDEX "vendor_payout_events_payoutId_idx" ON "vendor_payout_events"("payoutId");

-- CreateIndex
CREATE INDEX "vendor_payout_events_byId_idx" ON "vendor_payout_events"("byId");

-- AddForeignKey
ALTER TABLE "vendor_payouts" ADD CONSTRAINT "vendor_payouts_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payouts" ADD CONSTRAINT "vendor_payouts_joiningId_fkey" FOREIGN KEY ("joiningId") REFERENCES "joinings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payouts" ADD CONSTRAINT "vendor_payouts_paidById_fkey" FOREIGN KEY ("paidById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payout_events" ADD CONSTRAINT "vendor_payout_events_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "vendor_payouts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payout_events" ADD CONSTRAINT "vendor_payout_events_byId_fkey" FOREIGN KEY ("byId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
