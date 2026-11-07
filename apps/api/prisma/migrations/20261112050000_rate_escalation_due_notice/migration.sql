-- T-1121, D-641: a daily job tells the client's Manager and the Owner when a rate escalation schedule may be proposed.
-- One notice kind; it holds no new column (the once-per-occurrence key reuses notifications."documentKey").
-- The new enum value is not used in this file (Postgres refuses that in the same transaction).
ALTER TYPE "NotificationKind" ADD VALUE 'RATE_ESCALATION_DUE';
