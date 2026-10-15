-- CreateTable
CREATE TABLE "performance_targets" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "submissionsTarget" INTEGER NOT NULL DEFAULT 0,
    "joiningsTarget" INTEGER NOT NULL DEFAULT 0,
    "setById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "performance_targets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "performance_rewards" (
    "id" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "title" TEXT NOT NULL,
    "note" TEXT,
    "grantedById" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "performance_rewards_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "performance_targets_month_idx" ON "performance_targets"("month");

-- CreateIndex
CREATE INDEX "performance_targets_setById_idx" ON "performance_targets"("setById");

-- CreateIndex
CREATE UNIQUE INDEX "performance_targets_userId_month_key" ON "performance_targets"("userId", "month");

-- CreateIndex
CREATE INDEX "performance_rewards_recipientId_month_idx" ON "performance_rewards"("recipientId", "month");

-- CreateIndex
CREATE INDEX "performance_rewards_month_idx" ON "performance_rewards"("month");

-- CreateIndex
CREATE INDEX "performance_rewards_grantedById_idx" ON "performance_rewards"("grantedById");

-- AddForeignKey
ALTER TABLE "performance_targets" ADD CONSTRAINT "performance_targets_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "performance_targets" ADD CONSTRAINT "performance_targets_setById_fkey" FOREIGN KEY ("setById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "performance_rewards" ADD CONSTRAINT "performance_rewards_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "performance_rewards" ADD CONSTRAINT "performance_rewards_grantedById_fkey" FOREIGN KEY ("grantedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Rules Prisma can't express (T-405, D-049).
ALTER TABLE "performance_targets" ADD CONSTRAINT "performance_targets_month_first_day" CHECK (EXTRACT(DAY FROM "month") = 1);
ALTER TABLE "performance_targets" ADD CONSTRAINT "performance_targets_range" CHECK ("submissionsTarget" BETWEEN 0 AND 10000 AND "joiningsTarget" BETWEEN 0 AND 10000);
ALTER TABLE "performance_rewards" ADD CONSTRAINT "performance_rewards_month_first_day" CHECK (EXTRACT(DAY FROM "month") = 1);
ALTER TABLE "performance_rewards" ADD CONSTRAINT "performance_rewards_title_not_blank" CHECK (length(btrim("title")) > 0);
