-- CreateTable
CREATE TABLE "agency_brandings" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "accentColor" TEXT,
    "tagline" TEXT,
    "footerNote" TEXT,
    "logoKey" TEXT,
    "logoName" TEXT,
    "logoMimeType" TEXT,
    "logoSize" INTEGER,
    "logoWidth" INTEGER,
    "logoHeight" INTEGER,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agency_brandings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agency_notification_templates" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agency_notification_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agency_brandings_agencyId_key" ON "agency_brandings"("agencyId");

-- CreateIndex
CREATE INDEX "agency_brandings_updatedById_idx" ON "agency_brandings"("updatedById");

-- CreateIndex
CREATE INDEX "agency_notification_templates_updatedById_idx" ON "agency_notification_templates"("updatedById");

-- CreateIndex
CREATE UNIQUE INDEX "agency_notification_templates_agencyId_key_key" ON "agency_notification_templates"("agencyId", "key");

-- AddForeignKey
ALTER TABLE "agency_brandings" ADD CONSTRAINT "agency_brandings_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agency_brandings" ADD CONSTRAINT "agency_brandings_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agency_notification_templates" ADD CONSTRAINT "agency_notification_templates_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agency_notification_templates" ADD CONSTRAINT "agency_notification_templates_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
