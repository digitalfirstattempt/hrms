-- CreateEnum
CREATE TYPE "JoiningEmailStatus" AS ENUM ('SENT', 'FAILED');

-- CreateTable
CREATE TABLE "joining_emails" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "toEmails" TEXT NOT NULL,
    "ccEmails" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "status" "JoiningEmailStatus" NOT NULL,
    "error" TEXT,
    "providerMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "joining_emails_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "joining_emails_submissionId_createdAt_idx" ON "joining_emails"("submissionId", "createdAt");

-- AddForeignKey
ALTER TABLE "joining_emails" ADD CONSTRAINT "joining_emails_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "submissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
