-- CreateEnum
CREATE TYPE "AssetType" AS ENUM ('LAPTOP', 'DESKTOP', 'MONITOR', 'MOBILE', 'SIM_CARD', 'HEADSET', 'ACCESS_CARD', 'OTHER');

-- CreateTable
CREATE TABLE "assets" (
    "id" TEXT NOT NULL,
    "type" "AssetType" NOT NULL,
    "tag" TEXT NOT NULL,
    "serial" TEXT,
    "notes" TEXT,
    "createdById" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "archivedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_assignments" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fromDate" DATE NOT NULL,
    "returnedOn" DATE,
    "assignedById" TEXT NOT NULL,
    "returnedById" TEXT,
    "returnedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asset_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "assets_createdById_idx" ON "assets"("createdById");

-- CreateIndex
CREATE INDEX "assets_archivedById_idx" ON "assets"("archivedById");

-- CreateIndex
CREATE INDEX "assets_type_archivedAt_idx" ON "assets"("type", "archivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "assets_tag_key" ON "assets"("tag") WHERE ("archivedAt" IS NULL);

-- CreateIndex
CREATE INDEX "asset_assignments_userId_returnedOn_fromDate_idx" ON "asset_assignments"("userId", "returnedOn", "fromDate");

-- CreateIndex
CREATE INDEX "asset_assignments_assetId_fromDate_idx" ON "asset_assignments"("assetId", "fromDate");

-- CreateIndex
CREATE INDEX "asset_assignments_assignedById_idx" ON "asset_assignments"("assignedById");

-- CreateIndex
CREATE INDEX "asset_assignments_returnedById_idx" ON "asset_assignments"("returnedById");

-- CreateIndex
CREATE UNIQUE INDEX "asset_assignments_assetId_key" ON "asset_assignments"("assetId") WHERE ("returnedOn" IS NULL);

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_returnedById_fkey" FOREIGN KEY ("returnedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
