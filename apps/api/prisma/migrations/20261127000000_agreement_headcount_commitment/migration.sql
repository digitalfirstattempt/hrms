-- T-1093, D-1112: an agreed headcount on a client agreement, and the notice an exit raises when it takes the deployed headcount below it.
-- Additive: one nullable column (null = no commitment) and one notice kind.
ALTER TYPE "NotificationKind" ADD VALUE 'HEADCOUNT_UNDER_COMMITMENT';

ALTER TABLE "client_agreements" ADD COLUMN "committedHeadcount" INTEGER;
ALTER TABLE "client_agreements" ADD CONSTRAINT "client_agreements_committedHeadcount_check" CHECK ("committedHeadcount" IS NULL OR ("committedHeadcount" >= 1 AND "committedHeadcount" <= 100000));
