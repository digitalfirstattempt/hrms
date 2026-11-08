-- T-846c: make the schema and the migrations agree again, so `prisma migrate dev` proposes nothing.
-- Postgres stores `"status" IN (...)` on an enum column as `= ANY (ARRAY[...])`, which Prisma never matches against
-- the schema; the schema spells the rule as an OR and the index is rebuilt the same way (same name, same rule, no data
-- change). The platform_invoices index and foreign key already exist; the schema now declares them.
DROP INDEX "agency_registrations_email_key";
CREATE UNIQUE INDEX "agency_registrations_email_key" ON "agency_registrations"("email") WHERE ("status" = 'PENDING_VERIFICATION' OR "status" = 'PENDING_APPROVAL');
