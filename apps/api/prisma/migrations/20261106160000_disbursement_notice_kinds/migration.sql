-- T-1024, D-417: the two notices a failed or reversed salary payment raises. Used from the next migration on, never in this file.
ALTER TYPE "NotificationKind" ADD VALUE 'DISBURSEMENT_FAILED';
ALTER TYPE "NotificationKind" ADD VALUE 'DISBURSEMENT_REVERSED';
