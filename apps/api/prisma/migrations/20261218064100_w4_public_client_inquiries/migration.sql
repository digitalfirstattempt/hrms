-- AlterTable
ALTER TABLE "agencies" ADD COLUMN     "clientInquiryTokenHash" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "agencies_clientInquiryTokenHash_key" ON "agencies"("clientInquiryTokenHash");

