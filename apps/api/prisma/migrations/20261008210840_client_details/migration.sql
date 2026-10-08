-- CreateEnum
CREATE TYPE "ClientFeeModel" AS ENUM ('PER_JOINING', 'PER_SELECTION');

-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "address" TEXT,
ADD COLUMN     "billingDays" INTEGER,
ADD COLUMN     "city" TEXT,
ADD COLUMN     "closingDate" DATE,
ADD COLUMN     "feeModel" "ClientFeeModel" NOT NULL DEFAULT 'PER_JOINING',
ADD COLUMN     "feePaise" INTEGER,
ADD COLUMN     "gstin" TEXT,
ADD COLUMN     "industry" TEXT,
ADD COLUMN     "state" TEXT,
ADD COLUMN     "targetJoinings" INTEGER;

-- CreateTable
CREATE TABLE "client_contacts" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "designation" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_contacts_clientId_idx" ON "client_contacts"("clientId");

-- AddForeignKey
ALTER TABLE "client_contacts" ADD CONSTRAINT "client_contacts_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
