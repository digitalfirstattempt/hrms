-- CreateEnum
CREATE TYPE "LeadSource" AS ENUM ('NAUKRI', 'LINKEDIN', 'INDEED', 'APNA', 'WORK_INDIA', 'SHINE', 'FOUNDIT', 'INSTAGRAM', 'FACEBOOK', 'WHATSAPP', 'REFERRAL', 'WALK_IN', 'OTHER');

-- CreateTable
CREATE TABLE "leads" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "source" "LeadSource" NOT NULL,
    "skills" TEXT,
    "experienceMonths" INTEGER,
    "location" TEXT,
    "notes" TEXT,
    "ownerId" TEXT NOT NULL,
    "candidateId" TEXT,
    "convertedAt" TIMESTAMP(3),
    "convertedById" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "leads_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "leads_phone_key" ON "leads"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "leads_candidateId_key" ON "leads"("candidateId");

-- CreateIndex
CREATE INDEX "leads_ownerId_idx" ON "leads"("ownerId");

-- CreateIndex
CREATE INDEX "leads_convertedById_idx" ON "leads"("convertedById");

-- CreateIndex
CREATE INDEX "leads_source_idx" ON "leads"("source");

-- CreateIndex
CREATE INDEX "leads_location_idx" ON "leads"("location");

-- CreateIndex
CREATE INDEX "leads_createdAt_idx" ON "leads"("createdAt");

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "candidates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_convertedById_fkey" FOREIGN KEY ("convertedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Lead rules the API also checks (T-306, D-031): the phone is in its stored 10-digit form (D-025),
-- the email lower-case (D-009), experience not negative, and a conversion is recorded whole.
ALTER TABLE "leads" ADD CONSTRAINT "leads_phone_mobile" CHECK ("phone" ~ '^[6-9][0-9]{9}$');
ALTER TABLE "leads" ADD CONSTRAINT "leads_email_lowercase" CHECK ("email" = lower("email"));
ALTER TABLE "leads" ADD CONSTRAINT "leads_experience_months_nonnegative" CHECK ("experienceMonths" >= 0);
ALTER TABLE "leads" ADD CONSTRAINT "leads_converted_complete" CHECK (
  ("candidateId" IS NULL) = ("convertedAt" IS NULL)
  AND ("candidateId" IS NULL) = ("convertedById" IS NULL)
);
