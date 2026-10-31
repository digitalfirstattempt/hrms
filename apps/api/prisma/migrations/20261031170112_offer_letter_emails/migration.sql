-- CreateEnum
CREATE TYPE "OfferLetterEmailStatus" AS ENUM ('SENT', 'FAILED');

-- CreateTable
CREATE TABLE "offer_letter_emails" (
    "id" TEXT NOT NULL,
    "offerLetterId" TEXT NOT NULL,
    "toEmail" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "status" "OfferLetterEmailStatus" NOT NULL,
    "error" TEXT,
    "providerMessageId" TEXT,
    "sentById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "offer_letter_emails_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "offer_letter_emails_offerLetterId_createdAt_idx" ON "offer_letter_emails"("offerLetterId", "createdAt");

-- CreateIndex
CREATE INDEX "offer_letter_emails_sentById_idx" ON "offer_letter_emails"("sentById");

-- AddForeignKey
ALTER TABLE "offer_letter_emails" ADD CONSTRAINT "offer_letter_emails_offerLetterId_fkey" FOREIGN KEY ("offerLetterId") REFERENCES "offer_letters"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_letter_emails" ADD CONSTRAINT "offer_letter_emails_sentById_fkey" FOREIGN KEY ("sentById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
