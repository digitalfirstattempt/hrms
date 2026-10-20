-- T-760, D-078: leave can be a half day. `days` becomes `halfDays` (half-day units, 2 = one day),
-- existing rows double, and the first / last day can be marked half.
ALTER TABLE "leave_requests" DROP CONSTRAINT "leave_requests_days_range";
ALTER TABLE "leave_requests" RENAME COLUMN "days" TO "halfDays";
UPDATE "leave_requests" SET "halfDays" = "halfDays" * 2;
ALTER TABLE "leave_requests"
  ADD COLUMN "startHalf" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "endHalf" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_halfdays_range" CHECK ("halfDays" BETWEEN 1 AND 62);
