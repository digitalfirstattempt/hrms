-- CreateTable
CREATE TABLE "requirement_reminder_emails" (
    "id" TEXT NOT NULL,
    "requirementId" TEXT NOT NULL,
    "sentById" TEXT NOT NULL,
    "toEmails" TEXT NOT NULL,
    "ccEmails" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "status" "JoiningEmailStatus" NOT NULL,
    "error" TEXT,
    "providerMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "requirement_reminder_emails_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "requirement_reminder_emails_requirementId_createdAt_idx" ON "requirement_reminder_emails"("requirementId", "createdAt");

-- CreateIndex
CREATE INDEX "requirement_reminder_emails_sentById_idx" ON "requirement_reminder_emails"("sentById");

-- AddForeignKey
ALTER TABLE "requirement_reminder_emails" ADD CONSTRAINT "requirement_reminder_emails_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_reminder_emails" ADD CONSTRAINT "requirement_reminder_emails_sentById_fkey" FOREIGN KEY ("sentById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
