-- CreateEnum
CREATE TYPE "VendorSeatEventKind" AS ENUM ('CREATED', 'PASSWORD_RESET', 'DISABLED', 'ENABLED');

-- CreateTable
CREATE TABLE "vendor_seat_events" (
    "id" TEXT NOT NULL,
    "seatId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "kind" "VendorSeatEventKind" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_seat_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vendor_seat_events_seatId_createdAt_idx" ON "vendor_seat_events"("seatId", "createdAt");

-- CreateIndex
CREATE INDEX "vendor_seat_events_actorId_idx" ON "vendor_seat_events"("actorId");

-- AddForeignKey
ALTER TABLE "vendor_seat_events" ADD CONSTRAINT "vendor_seat_events_seatId_fkey" FOREIGN KEY ("seatId") REFERENCES "vendor_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_seat_events" ADD CONSTRAINT "vendor_seat_events_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "vendor_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

