-- T-1511, D-860: each platform admin is told once per confirmed agency request (AGENCY_REQUEST_PENDING).
-- The once-per-request key reuses notifications."documentKey".
-- The new enum value is not used in this file (Postgres refuses that in the same transaction).
ALTER TYPE "NotificationKind" ADD VALUE 'AGENCY_REQUEST_PENDING';
