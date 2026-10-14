-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "candidateId" TEXT;

-- CreateIndex
CREATE INDEX "tasks_candidateId_idx" ON "tasks"("candidateId");

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "candidates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
