-- CreateTable
CREATE TABLE "offer_letters" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "joiningDate" DATE NOT NULL,
    "designation" TEXT NOT NULL,
    "annualCtcPaise" INTEGER NOT NULL,
    "body" TEXT NOT NULL,
    "candidateName" TEXT NOT NULL,
    "clientName" TEXT NOT NULL,
    "jobTitle" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "offer_letters_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "offer_letters_createdById_idx" ON "offer_letters"("createdById");

-- CreateIndex
CREATE UNIQUE INDEX "offer_letters_submissionId_version_key" ON "offer_letters"("submissionId", "version");

-- AddForeignKey
ALTER TABLE "offer_letters" ADD CONSTRAINT "offer_letters_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "submissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_letters" ADD CONSTRAINT "offer_letters_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Offer letters (T-785, D-114): versions count from 1 and the CTC is a positive amount in paise.
ALTER TABLE "offer_letters" ADD CONSTRAINT "offer_letters_version_positive" CHECK ("version" > 0);
ALTER TABLE "offer_letters" ADD CONSTRAINT "offer_letters_ctc_positive" CHECK ("annualCtcPaise" > 0);
