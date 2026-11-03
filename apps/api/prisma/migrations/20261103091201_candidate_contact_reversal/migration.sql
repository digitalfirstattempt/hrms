-- CreateTable
CREATE TABLE "candidate_contact_reversals" (
    "id" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "reversedById" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "candidate_contact_reversals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "candidate_contact_reversals_contactId_key" ON "candidate_contact_reversals"("contactId");

-- CreateIndex
CREATE INDEX "candidate_contact_reversals_reversedById_idx" ON "candidate_contact_reversals"("reversedById");

-- AddForeignKey
ALTER TABLE "candidate_contact_reversals" ADD CONSTRAINT "candidate_contact_reversals_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "candidate_contacts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_contact_reversals" ADD CONSTRAINT "candidate_contact_reversals_reversedById_fkey" FOREIGN KEY ("reversedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A contact note is trimmed text of 1 to 500 characters, or absent.
ALTER TABLE "candidate_contacts" ADD CONSTRAINT "candidate_contacts_note_length" CHECK ("note" IS NULL OR length(btrim("note")) BETWEEN 1 AND 500);

-- A reversal reason is trimmed text of 1 to 500 characters.
ALTER TABLE "candidate_contact_reversals" ADD CONSTRAINT "candidate_contact_reversals_reason_length" CHECK (length(btrim("reason")) BETWEEN 1 AND 500);
