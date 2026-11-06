/*
  Warnings:

  - Added the required column `proposeFrom` to the `client_rate_escalations` table without a default value. This is not possible if the table is not empty.

*/
-- DropIndex
DROP INDEX "client_rate_escalations_status_nextOn_idx";

-- AlterTable
ALTER TABLE "client_rate_escalations" ADD COLUMN     "proposeFrom" DATE NOT NULL;

-- CreateIndex
CREATE INDEX "client_rate_escalations_status_proposeFrom_idx" ON "client_rate_escalations"("status", "proposeFrom");
