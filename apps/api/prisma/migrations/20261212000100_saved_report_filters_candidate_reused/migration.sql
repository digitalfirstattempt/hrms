-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'CANDIDATE_REUSED';

-- CreateTable
CREATE TABLE "saved_report_filters" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "kind" "ReportKind" NOT NULL,
    "name" TEXT NOT NULL,
    "q" TEXT,
    "status" TEXT,
    "costCentre" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "saved_report_filters_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "saved_report_filters_ownerId_kind_archivedAt_idx" ON "saved_report_filters"("ownerId", "kind", "archivedAt");

-- CreateIndex
CREATE INDEX "saved_report_filters_agencyId_idx" ON "saved_report_filters"("agencyId");

-- AddForeignKey
ALTER TABLE "saved_report_filters" ADD CONSTRAINT "saved_report_filters_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_report_filters" ADD CONSTRAINT "saved_report_filters_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
