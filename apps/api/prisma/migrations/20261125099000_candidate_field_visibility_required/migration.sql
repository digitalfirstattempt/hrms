-- AlterTable
ALTER TABLE "candidate_fields" ADD COLUMN     "hiddenFromRoles" "Role"[] DEFAULT ARRAY[]::"Role"[],
ADD COLUMN     "requiredAtSubmission" BOOLEAN NOT NULL DEFAULT false;
