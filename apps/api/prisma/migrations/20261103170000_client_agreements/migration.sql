-- CreateEnum
CREATE TYPE "ClientAgreementKind" AS ENUM ('MSA', 'ADDENDUM');

-- CreateEnum
CREATE TYPE "ClientAgreementStatus" AS ENUM ('DRAFT', 'ACTIVE', 'TERMINATED');

-- CreateTable
CREATE TABLE "client_agreements" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "kind" "ClientAgreementKind" NOT NULL,
    "title" TEXT NOT NULL,
    "status" "ClientAgreementStatus" NOT NULL DEFAULT 'DRAFT',
    "effectiveOn" DATE NOT NULL,
    "expiresOn" DATE,
    "archivedAt" TIMESTAMP(3),
    "archivedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_agreements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_agreement_versions" (
    "id" TEXT NOT NULL,
    "agreementId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "fileKey" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_agreement_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_agreements_clientId_idx" ON "client_agreements"("clientId");

-- CreateIndex
CREATE INDEX "client_agreements_archivedById_idx" ON "client_agreements"("archivedById");

-- CreateIndex
CREATE INDEX "client_agreements_expiresOn_idx" ON "client_agreements"("expiresOn");

-- CreateIndex
CREATE INDEX "client_agreement_versions_uploadedById_idx" ON "client_agreement_versions"("uploadedById");

-- CreateIndex
CREATE UNIQUE INDEX "client_agreement_versions_agreementId_version_key" ON "client_agreement_versions"("agreementId", "version");

-- AddForeignKey
ALTER TABLE "client_agreements" ADD CONSTRAINT "client_agreements_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_agreements" ADD CONSTRAINT "client_agreements_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_agreement_versions" ADD CONSTRAINT "client_agreement_versions_agreementId_fkey" FOREIGN KEY ("agreementId") REFERENCES "client_agreements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_agreement_versions" ADD CONSTRAINT "client_agreement_versions_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
