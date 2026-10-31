-- A break ends no earlier than it starts.
ALTER TABLE "attendance_breaks"
  ADD CONSTRAINT "attendance_breaks_end_after_start" CHECK ("endedAt" IS NULL OR "endedAt" >= "startedAt");
