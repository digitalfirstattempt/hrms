-- CreateEnum
CREATE TYPE "PayslipApprovalKind" AS ENUM ('APPROVED', 'REVOKED');

-- AlterTable
ALTER TABLE "payslip_approval_events" ADD COLUMN     "kind" "PayslipApprovalKind" NOT NULL DEFAULT 'APPROVED',
ADD COLUMN     "reason" TEXT;

-- A revoke carries its reason; an approval carries none (T-1022, D-1121).
ALTER TABLE "payslip_approval_events"
  ADD CONSTRAINT "payslip_approval_events_reason" CHECK (("kind" = 'REVOKED') = ("reason" IS NOT NULL));
