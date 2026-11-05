-- T-984: make the schema and the migrations agree, so `prisma migrate dev` on a fresh database creates nothing.
-- Postgres stores `"status" IN ('OPEN', 'IN_REVIEW')` on an enum column as `= ANY (ARRAY[...])`, which Prisma
-- never matched against the schema; the schema now spells the same rule as an OR and the indexes are rebuilt
-- the same way (same names, same rule, no data change).
DROP INDEX "vendor_tickets_candidateId_key";
DROP INDEX "vendor_tickets_payoutId_key";
CREATE UNIQUE INDEX "vendor_tickets_candidateId_key" ON "vendor_tickets"("candidateId") WHERE ("status" = 'OPEN' OR "status" = 'IN_REVIEW');
CREATE UNIQUE INDEX "vendor_tickets_payoutId_key" ON "vendor_tickets"("payoutId") WHERE ("status" = 'OPEN' OR "status" = 'IN_REVIEW');
