-- T-1011, D-570: tell the vendor's Manager and the Owner when the vendor sends or resends a file against a document
-- request. One notice kind; it holds no new column (the link opens the vendors list filtered to files waiting).
-- The new enum value is not used in this file (Postgres refuses that in the same transaction).
ALTER TYPE "NotificationKind" ADD VALUE 'VENDOR_FILE_SUBMITTED';
