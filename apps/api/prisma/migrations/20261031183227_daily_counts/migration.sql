-- CreateTable
CREATE TABLE "daily_counts" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "calls" INTEGER NOT NULL DEFAULT 0,
    "lineups" INTEGER NOT NULL DEFAULT 0,
    "interviews" INTEGER NOT NULL DEFAULT 0,
    "selections" INTEGER NOT NULL DEFAULT 0,
    "enteredById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "daily_counts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "daily_count_changes" (
    "id" TEXT NOT NULL,
    "dailyCountId" TEXT NOT NULL,
    "fromValue" JSONB,
    "toValue" JSONB NOT NULL,
    "reason" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "daily_count_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "daily_counts_day_idx" ON "daily_counts"("day");

-- CreateIndex
CREATE INDEX "daily_counts_enteredById_idx" ON "daily_counts"("enteredById");

-- CreateIndex
CREATE UNIQUE INDEX "daily_counts_userId_day_key" ON "daily_counts"("userId", "day");

-- CreateIndex
CREATE INDEX "daily_count_changes_dailyCountId_createdAt_idx" ON "daily_count_changes"("dailyCountId", "createdAt");

-- CreateIndex
CREATE INDEX "daily_count_changes_changedById_idx" ON "daily_count_changes"("changedById");

-- AddForeignKey
ALTER TABLE "daily_counts" ADD CONSTRAINT "daily_counts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_counts" ADD CONSTRAINT "daily_counts_enteredById_fkey" FOREIGN KEY ("enteredById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_count_changes" ADD CONSTRAINT "daily_count_changes_dailyCountId_fkey" FOREIGN KEY ("dailyCountId") REFERENCES "daily_counts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_count_changes" ADD CONSTRAINT "daily_count_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
