-- Minimum days in seat of an agreement version is 0 to 3650 like its other day counts (T-1004, D-970).
ALTER TABLE "vendor_commercial_agreements" ADD CONSTRAINT "vendor_commercial_agreements_min_seat_days" CHECK (
  "minSeatDays" IS NULL OR ("minSeatDays" >= 0 AND "minSeatDays" <= 3650)
);
