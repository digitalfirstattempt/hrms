-- CreateEnum
CREATE TYPE "TaxRegime" AS ENUM ('NEW', 'OLD');

-- CreateEnum
CREATE TYPE "TaxChangeKind" AS ENUM ('CONFIG', 'PERSON_REGIME');

-- AlterTable
ALTER TABLE "payslip_deductions" ALTER COLUMN "componentId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "payslips" ADD COLUMN     "tdsPaise" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "taxRegime" "TaxRegime" NOT NULL DEFAULT 'NEW';

-- CreateTable
CREATE TABLE "tax_regime_configs" (
    "id" TEXT NOT NULL,
    "regime" "TaxRegime" NOT NULL,
    "standardDeductionPaise" INTEGER NOT NULL,
    "rebateLimitPaise" INTEGER NOT NULL,
    "rebateMaxPaise" INTEGER NOT NULL,
    "cessBasisPoints" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tax_regime_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tax_slabs" (
    "id" TEXT NOT NULL,
    "configId" TEXT NOT NULL,
    "fromPaise" INTEGER NOT NULL,
    "rateBasisPoints" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tax_slabs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tax_changes" (
    "id" TEXT NOT NULL,
    "kind" "TaxChangeKind" NOT NULL,
    "regime" "TaxRegime",
    "userId" TEXT,
    "fromValue" JSONB,
    "toValue" JSONB NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tax_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tax_regime_configs_regime_key" ON "tax_regime_configs"("regime");

-- CreateIndex
CREATE UNIQUE INDEX "tax_slabs_configId_fromPaise_key" ON "tax_slabs"("configId", "fromPaise");

-- CreateIndex
CREATE INDEX "tax_changes_createdAt_idx" ON "tax_changes"("createdAt");

-- CreateIndex
CREATE INDEX "tax_changes_changedById_idx" ON "tax_changes"("changedById");

-- CreateIndex
CREATE INDEX "tax_changes_userId_idx" ON "tax_changes"("userId");

-- AddForeignKey
ALTER TABLE "tax_slabs" ADD CONSTRAINT "tax_slabs_configId_fkey" FOREIGN KEY ("configId") REFERENCES "tax_regime_configs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_changes" ADD CONSTRAINT "tax_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_changes" ADD CONSTRAINT "tax_changes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The Owner's tax rules hold only real amounts and rates; a slab never starts below 0.
ALTER TABLE "tax_regime_configs"
  ADD CONSTRAINT "tax_regime_configs_amounts" CHECK (
    "standardDeductionPaise" >= 0 AND "rebateLimitPaise" >= 0 AND "rebateMaxPaise" >= 0
    AND "cessBasisPoints" BETWEEN 0 AND 10000
    AND (("rebateLimitPaise" = 0) = ("rebateMaxPaise" = 0))
  );
ALTER TABLE "tax_slabs"
  ADD CONSTRAINT "tax_slabs_values" CHECK ("fromPaise" >= 0 AND "rateBasisPoints" BETWEEN 0 AND 10000);

-- TDS is a part of the payslip's deductions.
ALTER TABLE "payslips"
  ADD CONSTRAINT "payslips_tds_within_deductions" CHECK ("tdsPaise" >= 0 AND "tdsPaise" <= "deductionsPaise");
