-- T-2190 (D-22190): department holidays, the comp-off leave type and comp-off credits for work on a holiday.
-- Existing holidays get no departments (= everyone, as before) and existing leave types are not comp-off.

-- AlterTable
ALTER TABLE "holidays" ADD COLUMN     "departments" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "leave_types" ADD COLUMN     "compOff" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "comp_off_credits" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "attendanceDayId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "holidayName" TEXT NOT NULL,
    "workedMinutes" INTEGER NOT NULL,
    "halfDays" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comp_off_credits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "comp_off_credits_attendanceDayId_key" ON "comp_off_credits"("attendanceDayId");

-- CreateIndex
CREATE INDEX "comp_off_credits_agencyId_idx" ON "comp_off_credits"("agencyId");

-- CreateIndex
CREATE INDEX "comp_off_credits_userId_day_idx" ON "comp_off_credits"("userId", "day");

-- CreateIndex
CREATE UNIQUE INDEX "leave_types_one_comp_off" ON "leave_types"("agencyId") WHERE ("compOff");

-- AddForeignKey
ALTER TABLE "comp_off_credits" ADD CONSTRAINT "comp_off_credits_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comp_off_credits" ADD CONSTRAINT "comp_off_credits_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comp_off_credits" ADD CONSTRAINT "comp_off_credits_attendanceDayId_fkey" FOREIGN KEY ("attendanceDayId") REFERENCES "attendance_days"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A comp-off type is paid and its allowance is the credits earned, so it has no yearly number, carry-forward or pro-rating.
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_comp_off_check"
  CHECK (NOT "compOff" OR ("paid" AND "yearlyAllowanceDays" IS NULL AND "carryForwardDays" = 0 AND NOT "prorateFirstYear"));

-- A credit is a half day or a full day, for some worked time.
ALTER TABLE "comp_off_credits" ADD CONSTRAINT "comp_off_credits_half_days_check" CHECK ("halfDays" IN (1, 2));
ALTER TABLE "comp_off_credits" ADD CONSTRAINT "comp_off_credits_worked_check" CHECK ("workedMinutes" > 0);

-- Credits are their own log: never updated or deleted by the app.
CREATE TRIGGER "comp_off_credits_append_only" BEFORE UPDATE OR DELETE ON "comp_off_credits" FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();
