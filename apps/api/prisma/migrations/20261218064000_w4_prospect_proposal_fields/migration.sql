-- CreateEnum
CREATE TYPE "ProspectProposalDirection" AS ENUM ('RECEIVED', 'SENT');

-- AlterTable
ALTER TABLE "client_inquiries" ADD COLUMN     "clientId" TEXT;

-- AlterTable
ALTER TABLE "client_inquiry_routes" ADD COLUMN     "clientId" TEXT,
ALTER COLUMN "source" DROP NOT NULL;

-- AlterTable
ALTER TABLE "client_prospects" ADD COLUMN     "clientType" "ClientServiceType",
ADD COLUMN     "followUpDate" DATE,
ADD COLUMN     "proposalDirection" "ProspectProposalDirection",
ADD COLUMN     "proposedPayoutBp" INTEGER,
ADD COLUMN     "replacementRemarks" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "client_inquiry_routes_clientId_key" ON "client_inquiry_routes"("clientId");

-- AddForeignKey
ALTER TABLE "client_inquiries" ADD CONSTRAINT "client_inquiries_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_inquiry_routes" ADD CONSTRAINT "client_inquiry_routes_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A route is a source rule or a responsible-client rule, never both or neither (T-1693, D-2250).
ALTER TABLE "client_inquiry_routes" ADD CONSTRAINT "client_inquiry_routes_one_key" CHECK (num_nonnulls("source", "clientId") = 1);

-- The proposed payout is a percent of CTC in basis points (T-1693, D-2250).
ALTER TABLE "client_prospects" ADD CONSTRAINT "client_prospects_proposed_payout_bp" CHECK ("proposedPayoutBp" IS NULL OR ("proposedPayoutBp" >= 0 AND "proposedPayoutBp" <= 10000));
