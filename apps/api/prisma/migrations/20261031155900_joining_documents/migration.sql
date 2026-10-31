-- CreateEnum
CREATE TYPE "JoiningDocumentType" AS ENUM ('ID_PROOF', 'ADDRESS_PROOF', 'EDUCATION_CERTIFICATES', 'RELIEVING_LETTER', 'PAYSLIPS', 'PHOTO');

-- CreateEnum
CREATE TYPE "JoiningDocumentStatus" AS ENUM ('PENDING', 'RECEIVED', 'WAIVED');

-- CreateTable
CREATE TABLE "joining_documents" (
    "id" TEXT NOT NULL,
    "joiningId" TEXT NOT NULL,
    "documentType" "JoiningDocumentType" NOT NULL,
    "status" "JoiningDocumentStatus" NOT NULL,
    "tickedById" TEXT NOT NULL,
    "tickedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "joining_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "joining_documents_tickedById_idx" ON "joining_documents"("tickedById");

-- CreateIndex
CREATE UNIQUE INDEX "joining_documents_joiningId_documentType_key" ON "joining_documents"("joiningId", "documentType");

-- AddForeignKey
ALTER TABLE "joining_documents" ADD CONSTRAINT "joining_documents_joiningId_fkey" FOREIGN KEY ("joiningId") REFERENCES "joinings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "joining_documents" ADD CONSTRAINT "joining_documents_tickedById_fkey" FOREIGN KEY ("tickedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
