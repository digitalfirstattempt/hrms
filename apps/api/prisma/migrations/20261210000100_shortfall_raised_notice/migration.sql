-- T-1726 round 2, D-1799: the notice that tells a person's manager a day was checked out under the active-hours target.
-- Additive: one notice kind.
ALTER TYPE "NotificationKind" ADD VALUE 'SHORTFALL_RAISED';
