-- CreateEnum
CREATE TYPE "CandidateGender" AS ENUM ('MALE', 'FEMALE', 'OTHER');

-- AlterEnum
ALTER TYPE "ContactOutcome" ADD VALUE 'NOT_CONNECTED';

-- AlterTable
ALTER TABLE "candidates" ADD COLUMN     "cvSharedWith" TEXT,
ADD COLUMN     "dateOfBirth" DATE,
ADD COLUMN     "gender" "CandidateGender",
ADD COLUMN     "sector" TEXT;
