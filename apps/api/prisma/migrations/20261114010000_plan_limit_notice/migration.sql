-- T-1574, D-814: the Owner is told once per plan limit, level (80, 100 percent) and month.
-- The new enum value holds no new column (the once-per-month key reuses notifications."documentKey").
-- The new enum value is not used in this file (Postgres refuses that in the same transaction).
ALTER TYPE "NotificationKind" ADD VALUE 'PLAN_LIMIT_NOTICE';
