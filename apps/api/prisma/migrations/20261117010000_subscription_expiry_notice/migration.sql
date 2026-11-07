-- T-1593, D-833: the bell tells the Owner (SUBSCRIPTION_EXPIRY) and Managers and Accounts (SUBSCRIPTION_EXPIRY_INFO)
-- once per expiry notice kind and period end. The once-per-period key reuses notifications."documentKey".
-- The new enum values are not used in this file (Postgres refuses that in the same transaction).
ALTER TYPE "NotificationKind" ADD VALUE 'SUBSCRIPTION_EXPIRY';
ALTER TYPE "NotificationKind" ADD VALUE 'SUBSCRIPTION_EXPIRY_INFO';
