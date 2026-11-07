-- T-1502, D-800: a staff email is unique per agency, not across the platform. Widening a unique index cannot
-- create a duplicate, so the swap is safe on existing data. The lower-case CHECK stays.
DROP INDEX "users_email_key";
CREATE UNIQUE INDEX "users_agencyId_email_key" ON "users"("agencyId", "email");
