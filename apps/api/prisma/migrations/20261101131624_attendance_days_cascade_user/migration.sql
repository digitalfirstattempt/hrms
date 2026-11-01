-- DropForeignKey
ALTER TABLE "attendance_days" DROP CONSTRAINT "attendance_days_userId_fkey";

-- AddForeignKey
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
