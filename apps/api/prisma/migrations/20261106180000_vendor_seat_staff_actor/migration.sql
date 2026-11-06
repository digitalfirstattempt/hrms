-- AlterTable
ALTER TABLE "vendor_seat_events" ADD COLUMN     "staffActorId" TEXT,
ALTER COLUMN "actorId" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "vendor_seat_events_staffActorId_idx" ON "vendor_seat_events"("staffActorId");

-- AddForeignKey
ALTER TABLE "vendor_seat_events" ADD CONSTRAINT "vendor_seat_events_staffActorId_fkey" FOREIGN KEY ("staffActorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Exactly one actor: the vendor's main login or a staff user (T-1140, D-430).
ALTER TABLE "vendor_seat_events" ADD CONSTRAINT "vendor_seat_events_one_actor" CHECK (("actorId" IS NULL) <> ("staffActorId" IS NULL));
