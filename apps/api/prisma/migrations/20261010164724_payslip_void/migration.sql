-- DropIndex
DROP INDEX "payslips_userId_month_key";

-- AlterTable
ALTER TABLE "payslips" ADD COLUMN     "archivedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "payslip_voids" (
    "id" TEXT NOT NULL,
    "payslipId" TEXT NOT NULL,
    "replacementId" TEXT,
    "reason" TEXT NOT NULL,
    "voidedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payslip_voids_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payslip_voids_payslipId_key" ON "payslip_voids"("payslipId");

-- CreateIndex
CREATE UNIQUE INDEX "payslip_voids_replacementId_key" ON "payslip_voids"("replacementId");

-- CreateIndex
CREATE INDEX "payslip_voids_voidedById_idx" ON "payslip_voids"("voidedById");

-- CreateIndex
CREATE UNIQUE INDEX "payslips_userId_month_key" ON "payslips"("userId", "month") WHERE ("archivedAt" IS NULL);

-- AddForeignKey
ALTER TABLE "payslip_voids" ADD CONSTRAINT "payslip_voids_payslipId_fkey" FOREIGN KEY ("payslipId") REFERENCES "payslips"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_voids" ADD CONSTRAINT "payslip_voids_replacementId_fkey" FOREIGN KEY ("replacementId") REFERENCES "payslips"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_voids" ADD CONSTRAINT "payslip_voids_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A void always says why, and a payslip never replaces itself (T-507, D-029).
ALTER TABLE "payslip_voids" ADD CONSTRAINT "payslip_voids_reason_not_blank" CHECK (btrim("reason") <> '');
ALTER TABLE "payslip_voids" ADD CONSTRAINT "payslip_voids_replacement_not_self" CHECK ("replacementId" IS NULL OR "replacementId" <> "payslipId");
