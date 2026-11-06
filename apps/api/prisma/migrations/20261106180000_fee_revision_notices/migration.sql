-- T-1016, D-470: tell the Owner and the client's Manager when a fee revision is asked and the requester when it is
-- decided. Two notice kinds, and the client a notice is about so it opens that client's sheet.
-- The new enum values are not used in this file (Postgres refuses that in the same transaction).
ALTER TYPE "NotificationKind" ADD VALUE 'FEE_REVISION_ASKED';
ALTER TYPE "NotificationKind" ADD VALUE 'FEE_REVISION_DECIDED';

ALTER TABLE "notifications" ADD COLUMN "clientId" TEXT;

CREATE INDEX "notifications_clientId_idx" ON "notifications"("clientId");

ALTER TABLE "notifications" ADD CONSTRAINT "notifications_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;
