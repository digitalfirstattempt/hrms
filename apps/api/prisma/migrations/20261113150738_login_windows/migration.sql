-- CreateTable
CREATE TABLE "login_windows" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "grantedById" TEXT NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "login_windows_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "login_windows_userId_startDate_endDate_idx" ON "login_windows"("userId", "startDate", "endDate");

-- CreateIndex
CREATE INDEX "login_windows_grantedById_idx" ON "login_windows"("grantedById");

-- AddForeignKey
ALTER TABLE "login_windows" ADD CONSTRAINT "login_windows_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "login_windows" ADD CONSTRAINT "login_windows_grantedById_fkey" FOREIGN KEY ("grantedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
