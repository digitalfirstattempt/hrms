-- T-1503, D-791: a lead belongs to an agency (its adder's); a phone is unique per agency, not across them.
ALTER TABLE "leads" ADD COLUMN "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

UPDATE "leads" l SET "agencyId" = u."agencyId" FROM "users" u WHERE u."id" = l."ownerId";

DROP INDEX "leads_phone_key";
CREATE UNIQUE INDEX "leads_agencyId_phone_key" ON "leads"("agencyId", "phone");
