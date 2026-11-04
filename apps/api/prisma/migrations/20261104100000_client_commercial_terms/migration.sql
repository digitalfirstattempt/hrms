-- CreateEnum
CREATE TYPE "ClientCommercialModel" AS ENUM ('FLAT', 'PERCENT_OF_CTC', 'SLAB', 'MILESTONE');

-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "commercialModel" "ClientCommercialModel" NOT NULL DEFAULT 'FLAT',
ADD COLUMN     "feeBasisPoints" INTEGER,
ADD COLUMN     "feeRules" JSONB,
ADD COLUMN     "minFeePaise" INTEGER;

-- CreateTable
CREATE TABLE "client_commercial_snapshots" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "model" "ClientCommercialModel" NOT NULL,
    "feePaise" INTEGER,
    "feeBasisPoints" INTEGER,
    "minFeePaise" INTEGER,
    "feeRules" JSONB,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_commercial_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_commercial_snapshots_changedById_idx" ON "client_commercial_snapshots"("changedById");

-- CreateIndex
CREATE INDEX "client_commercial_snapshots_createdAt_idx" ON "client_commercial_snapshots"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "client_commercial_snapshots_clientId_version_key" ON "client_commercial_snapshots"("clientId", "version");

-- AddForeignKey
ALTER TABLE "client_commercial_snapshots" ADD CONSTRAINT "client_commercial_snapshots_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_commercial_snapshots" ADD CONSTRAINT "client_commercial_snapshots_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- The terms must hold together (T-893, D-267); the API checks the same rules with `commercialTermsError`.
ALTER TABLE "clients" ADD CONSTRAINT "clients_commercial_terms" CHECK (
  ("feeBasisPoints" IS NULL OR "feeBasisPoints" BETWEEN 1 AND 10000)
  AND ("minFeePaise" IS NULL OR "minFeePaise" >= 0)
  AND ("commercialModel" IN ('SLAB', 'MILESTONE') OR "feeRules" IS NULL)
  AND ("commercialModel" <> 'PERCENT_OF_CTC' OR "feeBasisPoints" IS NOT NULL)
  AND ("commercialModel" = 'PERCENT_OF_CTC' OR "feeBasisPoints" IS NULL)
);
ALTER TABLE "client_commercial_snapshots" ADD CONSTRAINT "client_commercial_snapshots_version_positive" CHECK ("version" >= 1);
