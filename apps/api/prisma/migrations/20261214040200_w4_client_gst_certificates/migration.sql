-- CreateTable
CREATE TABLE "client_gst_certificates" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "fileKey" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_gst_certificates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_gst_certificates_uploadedById_idx" ON "client_gst_certificates"("uploadedById");

-- CreateIndex
CREATE UNIQUE INDEX "client_gst_certificates_clientId_version_key" ON "client_gst_certificates"("clientId", "version");

-- AddForeignKey
ALTER TABLE "client_gst_certificates" ADD CONSTRAINT "client_gst_certificates_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_gst_certificates" ADD CONSTRAINT "client_gst_certificates_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Versions count from 1; a stored file is never empty (T-1701, D-2131).
ALTER TABLE "client_gst_certificates" ADD CONSTRAINT "client_gst_certificates_version_positive" CHECK ("version" >= 1);
ALTER TABLE "client_gst_certificates" ADD CONSTRAINT "client_gst_certificates_size_positive" CHECK ("sizeBytes" > 0);
