-- T-1581, D-845: the Owner is told once per platform invoice when it is issued (PLATFORM_INVOICE_ISSUED) and when it is
-- overdue (PLATFORM_INVOICE_OVERDUE). The once-per-invoice key reuses notifications."documentKey".
-- The new enum values are not used in this file (Postgres refuses that in the same transaction).
ALTER TYPE "NotificationKind" ADD VALUE 'PLATFORM_INVOICE_ISSUED';
ALTER TYPE "NotificationKind" ADD VALUE 'PLATFORM_INVOICE_OVERDUE';
