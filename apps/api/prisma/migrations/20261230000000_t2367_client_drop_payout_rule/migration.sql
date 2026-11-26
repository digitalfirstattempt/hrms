-- T-2367 (D-22367): a per-client drop payout rule. Existing clients get the default, Pro rata (the old dropout rule).
CREATE TYPE "ClientDropPayoutRule" AS ENUM ('ZERO', 'PRO_RATA', 'FULL');

ALTER TABLE "clients" ADD COLUMN "dropPayoutRule" "ClientDropPayoutRule" NOT NULL DEFAULT 'PRO_RATA';

-- An incentive cut to the days served by the rule leaves a REDUCED event.
ALTER TYPE "IncentiveEventKind" ADD VALUE 'REDUCED';
