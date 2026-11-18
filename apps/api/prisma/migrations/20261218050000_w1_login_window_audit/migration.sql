-- AlterTable
ALTER TABLE "login_windows" ADD COLUMN     "firstUsedAt" TIMESTAMP(3),
ADD COLUMN     "revokedById" TEXT;

-- CreateIndex
CREATE INDEX "login_windows_revokedById_idx" ON "login_windows"("revokedById");

-- AddForeignKey
ALTER TABLE "login_windows" ADD CONSTRAINT "login_windows_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
