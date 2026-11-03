-- CreateEnum
CREATE TYPE "ContactChannel" AS ENUM ('CALL', 'WHATSAPP', 'EMAIL', 'SMS');

-- CreateEnum
CREATE TYPE "ContactOutcome" AS ENUM ('INTERESTED', 'CALL_BACK_LATER', 'NO_RESPONSE', 'NOT_INTERESTED', 'DO_NOT_CONTACT');

-- CreateTable
CREATE TABLE "candidate_contacts" (
    "id" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "contactedById" TEXT NOT NULL,
    "channel" "ContactChannel" NOT NULL,
    "outcome" "ContactOutcome" NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "candidate_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "candidate_contacts_candidateId_createdAt_idx" ON "candidate_contacts"("candidateId", "createdAt");

-- CreateIndex
CREATE INDEX "candidate_contacts_contactedById_idx" ON "candidate_contacts"("contactedById");

-- AddForeignKey
ALTER TABLE "candidate_contacts" ADD CONSTRAINT "candidate_contacts_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "candidates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_contacts" ADD CONSTRAINT "candidate_contacts_contactedById_fkey" FOREIGN KEY ("contactedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
