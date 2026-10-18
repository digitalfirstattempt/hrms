-- CreateTable
CREATE TABLE "shifts" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shifts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "shifts_name_key" ON "shifts"("name") WHERE ("archivedAt" IS NULL);

-- T-422 (D-082): same rules as the shift on `users` (D-028): each a minute of the day, start and end differ.
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_start_minute_range" CHECK ("startMinute" >= 0 AND "startMinute" < 1440);
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_end_minute_range" CHECK ("endMinute" >= 0 AND "endMinute" < 1440);
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_not_empty" CHECK ("startMinute" <> "endMinute");
