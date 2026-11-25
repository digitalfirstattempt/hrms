-- AlterTable
ALTER TABLE "joinings" ADD COLUMN     "employeeCode" TEXT;

-- CreateTable
CREATE TABLE "joining_employee_code_changes" (
    "id" TEXT NOT NULL,
    "joiningId" TEXT NOT NULL,
    "fromCode" TEXT,
    "toCode" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "joining_employee_code_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "joining_employee_code_changes_joiningId_idx" ON "joining_employee_code_changes"("joiningId");

-- CreateIndex
CREATE INDEX "joining_employee_code_changes_changedById_idx" ON "joining_employee_code_changes"("changedById");

-- CreateIndex
CREATE INDEX "joining_employee_code_changes_createdAt_idx" ON "joining_employee_code_changes"("createdAt");

-- AddForeignKey
ALTER TABLE "joining_employee_code_changes" ADD CONSTRAINT "joining_employee_code_changes_joiningId_fkey" FOREIGN KEY ("joiningId") REFERENCES "joinings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "joining_employee_code_changes" ADD CONSTRAINT "joining_employee_code_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- T-2361: an EMP ID is non-blank and at most 50 characters (EMPLOYEE_CODE_MAX); existing rows are null.
ALTER TABLE "joinings" ADD CONSTRAINT "joinings_employee_code_check" CHECK (
  "employeeCode" IS NULL OR (btrim("employeeCode") <> '' AND char_length("employeeCode") <= 50)
);

-- T-2154 (D-22154): an Audit Center table is append-only.
CREATE TRIGGER "joining_employee_code_changes_append_only" BEFORE UPDATE OR DELETE ON "joining_employee_code_changes" FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();
