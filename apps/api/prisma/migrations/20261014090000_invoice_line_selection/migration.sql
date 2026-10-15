-- AlterTable
ALTER TABLE "invoice_lines" ADD COLUMN     "selectedOn" DATE,
ADD COLUMN     "submissionId" TEXT,
ALTER COLUMN "joiningId" DROP NOT NULL,
ALTER COLUMN "joiningDate" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "invoice_lines_submissionId_key" ON "invoice_lines"("submissionId") WHERE ("archivedAt" IS NULL);

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "submissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A line bills exactly one thing: a joining (client billed per joining) or a selection (client billed
-- per selection), each with its own date (T-513, D-047).
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_joining_xor_selection" CHECK (
  ("joiningId" IS NOT NULL AND "joiningDate" IS NOT NULL AND "submissionId" IS NULL AND "selectedOn" IS NULL)
  OR ("joiningId" IS NULL AND "joiningDate" IS NULL AND "submissionId" IS NOT NULL AND "selectedOn" IS NOT NULL)
);
