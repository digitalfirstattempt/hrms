-- One active primary contact per client (T-714, D-012). Concurrent make-primary calls could
-- leave two, so first keep only one primary per client, the one written last (newest
-- "updatedAt", then "id", an approximation of the last make-primary), and demote the others to
-- ordinary contacts, then let the database refuse a second one.
UPDATE "client_contacts" AS c
SET "isPrimary" = false
WHERE c."isPrimary" = true
  AND c."archivedAt" IS NULL
  AND EXISTS (
    SELECT 1 FROM "client_contacts" AS n
    WHERE n."clientId" = c."clientId"
      AND n."isPrimary" = true
      AND n."archivedAt" IS NULL
      AND (n."updatedAt", n."id") > (c."updatedAt", c."id")
  );

-- CreateIndex
CREATE UNIQUE INDEX "client_contacts_clientId_key" ON "client_contacts"("clientId") WHERE ("isPrimary" = true AND "archivedAt" IS NULL);
