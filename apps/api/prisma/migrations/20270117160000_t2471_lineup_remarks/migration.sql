-- AlterTable
ALTER TABLE "submissions" ADD COLUMN     "managerRemark" TEXT,
ADD COLUMN     "referenceRemark" TEXT;

-- Lineups remarks (T-2471, D-22471): at most 500 characters each; existing rows hold null.
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_reference_remark_len" CHECK ("referenceRemark" IS NULL OR char_length("referenceRemark") <= 500);
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_manager_remark_len" CHECK ("managerRemark" IS NULL OR char_length("managerRemark") <= 500);
