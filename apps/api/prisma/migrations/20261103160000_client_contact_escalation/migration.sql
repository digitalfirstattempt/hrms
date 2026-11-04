-- CreateEnum
CREATE TYPE "ClientContactFunction" AS ENUM ('HR', 'FINANCE', 'OPERATIONS', 'OTHER');

-- AlterTable
ALTER TABLE "client_contacts" ADD COLUMN     "escalationLevel" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "function" "ClientContactFunction" NOT NULL DEFAULT 'OTHER';

-- Level is 1 (first call) to 3 (last resort).
ALTER TABLE "client_contacts" ADD CONSTRAINT "client_contacts_escalationLevel_check" CHECK ("escalationLevel" BETWEEN 1 AND 3);
