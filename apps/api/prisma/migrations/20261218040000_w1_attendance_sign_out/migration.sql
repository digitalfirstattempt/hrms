-- AlterTable
ALTER TABLE "attendance_breaks" ADD COLUMN     "signedOut" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "attendance_days" ADD COLUMN     "checkOutBySignOut" BOOLEAN NOT NULL DEFAULT false;
