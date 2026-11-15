-- CreateTable
CREATE TABLE "replacement_reminder_emails" (
    "id" TEXT NOT NULL,
    "replacementCaseId" TEXT NOT NULL,
    "sentById" TEXT NOT NULL,
    "toEmails" TEXT NOT NULL,
    "ccEmails" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "status" "JoiningEmailStatus" NOT NULL,
    "error" TEXT,
    "providerMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "replacement_reminder_emails_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "replacement_reminder_emails_replacementCaseId_createdAt_idx" ON "replacement_reminder_emails"("replacementCaseId", "createdAt");

-- CreateIndex
CREATE INDEX "replacement_reminder_emails_sentById_idx" ON "replacement_reminder_emails"("sentById");

-- AddForeignKey
ALTER TABLE "replacement_reminder_emails" ADD CONSTRAINT "replacement_reminder_emails_replacementCaseId_fkey" FOREIGN KEY ("replacementCaseId") REFERENCES "replacement_cases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "replacement_reminder_emails" ADD CONSTRAINT "replacement_reminder_emails_sentById_fkey" FOREIGN KEY ("sentById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
