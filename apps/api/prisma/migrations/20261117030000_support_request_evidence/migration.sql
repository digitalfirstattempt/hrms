-- CreateTable
CREATE TABLE "support_request_evidence" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "byAgency" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "support_request_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "support_request_evidence_requestId_idx" ON "support_request_evidence"("requestId");

-- CreateIndex
CREATE INDEX "support_request_evidence_uploadedById_idx" ON "support_request_evidence"("uploadedById");

-- AddForeignKey
ALTER TABLE "support_request_evidence" ADD CONSTRAINT "support_request_evidence_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "support_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_request_evidence" ADD CONSTRAINT "support_request_evidence_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
