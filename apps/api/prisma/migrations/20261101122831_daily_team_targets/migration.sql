-- AlterTable
ALTER TABLE "performance_targets" ADD COLUMN     "dailyJoiningsTarget" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "dailySubmissionsTarget" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "performance_team_targets" (
    "id" TEXT NOT NULL,
    "teamLeadId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "submissionsTarget" INTEGER NOT NULL DEFAULT 0,
    "joiningsTarget" INTEGER NOT NULL DEFAULT 0,
    "setById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "performance_team_targets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "performance_team_targets_month_idx" ON "performance_team_targets"("month");

-- CreateIndex
CREATE INDEX "performance_team_targets_setById_idx" ON "performance_team_targets"("setById");

-- CreateIndex
CREATE UNIQUE INDEX "performance_team_targets_teamLeadId_month_key" ON "performance_team_targets"("teamLeadId", "month");

-- AddForeignKey
ALTER TABLE "performance_team_targets" ADD CONSTRAINT "performance_team_targets_teamLeadId_fkey" FOREIGN KEY ("teamLeadId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "performance_team_targets" ADD CONSTRAINT "performance_team_targets_setById_fkey" FOREIGN KEY ("setById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
