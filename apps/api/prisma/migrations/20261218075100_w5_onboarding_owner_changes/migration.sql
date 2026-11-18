-- CreateTable
CREATE TABLE "joining_active_changes" (
    "id" TEXT NOT NULL,
    "joiningId" TEXT NOT NULL,
    "fromDate" DATE,
    "toDate" DATE,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "joining_active_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "onboarding_owner_changes" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "clientId" TEXT,
    "fromOwnerId" TEXT,
    "toOwnerId" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "onboarding_owner_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "joining_active_changes_joiningId_idx" ON "joining_active_changes"("joiningId");

-- CreateIndex
CREATE INDEX "joining_active_changes_changedById_idx" ON "joining_active_changes"("changedById");

-- CreateIndex
CREATE INDEX "joining_active_changes_createdAt_idx" ON "joining_active_changes"("createdAt");

-- CreateIndex
CREATE INDEX "onboarding_owner_changes_agencyId_idx" ON "onboarding_owner_changes"("agencyId");

-- CreateIndex
CREATE INDEX "onboarding_owner_changes_clientId_idx" ON "onboarding_owner_changes"("clientId");

-- CreateIndex
CREATE INDEX "onboarding_owner_changes_fromOwnerId_idx" ON "onboarding_owner_changes"("fromOwnerId");

-- CreateIndex
CREATE INDEX "onboarding_owner_changes_toOwnerId_idx" ON "onboarding_owner_changes"("toOwnerId");

-- CreateIndex
CREATE INDEX "onboarding_owner_changes_changedById_idx" ON "onboarding_owner_changes"("changedById");

-- CreateIndex
CREATE INDEX "onboarding_owner_changes_createdAt_idx" ON "onboarding_owner_changes"("createdAt");

-- AddForeignKey
ALTER TABLE "joining_active_changes" ADD CONSTRAINT "joining_active_changes_joiningId_fkey" FOREIGN KEY ("joiningId") REFERENCES "joinings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "joining_active_changes" ADD CONSTRAINT "joining_active_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "onboarding_owner_changes" ADD CONSTRAINT "onboarding_owner_changes_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "onboarding_owner_changes" ADD CONSTRAINT "onboarding_owner_changes_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "onboarding_owner_changes" ADD CONSTRAINT "onboarding_owner_changes_fromOwnerId_fkey" FOREIGN KEY ("fromOwnerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "onboarding_owner_changes" ADD CONSTRAINT "onboarding_owner_changes_toOwnerId_fkey" FOREIGN KEY ("toOwnerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "onboarding_owner_changes" ADD CONSTRAINT "onboarding_owner_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
