-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationKind" ADD VALUE 'PAYSLIP_READY';
ALTER TYPE "NotificationKind" ADD VALUE 'EXPENSE_ASKED';
ALTER TYPE "NotificationKind" ADD VALUE 'EXPENSE_DECIDED';
ALTER TYPE "NotificationKind" ADD VALUE 'POLICY_PUBLISHED';
ALTER TYPE "NotificationKind" ADD VALUE 'ANNOUNCEMENT_POSTED';
