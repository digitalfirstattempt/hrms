-- AlterTable
ALTER TABLE "requirements" ADD COLUMN     "applyToken" TEXT;

-- CreateTable
CREATE TABLE "job_applications" (
    "id" TEXT NOT NULL,
    "code" SERIAL NOT NULL,
    "requirementId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "skills" TEXT,
    "note" TEXT,
    "source" TEXT NOT NULL DEFAULT 'direct',
    "utmMedium" TEXT,
    "utmCampaign" TEXT,
    "viewedAt" TIMESTAMP(3),
    "viewedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_applications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "job_applications_code_key" ON "job_applications"("code");

-- CreateIndex
CREATE INDEX "job_applications_requirementId_createdAt_idx" ON "job_applications"("requirementId", "createdAt");

-- CreateIndex
CREATE INDEX "job_applications_viewedById_idx" ON "job_applications"("viewedById");

-- CreateIndex
CREATE UNIQUE INDEX "job_applications_requirementId_phone_key" ON "job_applications"("requirementId", "phone");

-- CreateIndex
CREATE UNIQUE INDEX "requirements_applyToken_key" ON "requirements"("applyToken");

-- AddForeignKey
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_viewedById_fkey" FOREIGN KEY ("viewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

