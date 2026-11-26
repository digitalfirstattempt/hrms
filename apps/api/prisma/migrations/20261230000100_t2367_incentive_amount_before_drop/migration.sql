-- T-2367 (D-22367): the amount an incentive had before the client's drop payout rule cut it, so a replacement joining
-- or a return to Joined can put it back.
ALTER TABLE "incentives" ADD COLUMN "amountBeforeDropPaise" INTEGER;
