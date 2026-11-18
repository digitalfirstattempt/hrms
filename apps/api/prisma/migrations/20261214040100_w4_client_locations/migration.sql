-- CreateTable
CREATE TABLE "client_locations" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "state" TEXT,
    "address" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_locations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_locations_city_idx" ON "client_locations"("city");

-- CreateIndex
CREATE UNIQUE INDEX "client_locations_clientId_city_state_key" ON "client_locations"("clientId", "city", "state");

-- AddForeignKey
ALTER TABLE "client_locations" ADD CONSTRAINT "client_locations_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A client's one city becomes its first location (T-2051, D-2130); the billing address columns stay.
INSERT INTO "client_locations" ("id", "clientId", "city", "state", "address")
SELECT gen_random_uuid()::text, "id", btrim("city"), NULLIF(btrim("state"), ''), NULLIF(btrim("address"), '')
FROM "clients"
WHERE "city" IS NOT NULL AND btrim("city") <> '';
