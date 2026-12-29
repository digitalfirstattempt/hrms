-- T-2331a (D-22331a): weekly offs per department, employee group or employee over the agency's. No row = nothing changes.

-- CreateTable
CREATE TABLE "weekly_off_overrides" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "scopeKind" "PolicyScopeKind" NOT NULL,
    "scopeValue" TEXT NOT NULL,
    "scopeLabel" TEXT,
    "scopeUserId" TEXT,
    "weeklyOffDays" INTEGER[],
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "archivedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "weekly_off_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "weekly_off_overrides_agencyId_archivedAt_idx" ON "weekly_off_overrides"("agencyId", "archivedAt");

-- CreateIndex
CREATE INDEX "weekly_off_overrides_scopeUserId_idx" ON "weekly_off_overrides"("scopeUserId");

-- CreateIndex
CREATE INDEX "weekly_off_overrides_createdById_idx" ON "weekly_off_overrides"("createdById");

-- CreateIndex
CREATE INDEX "weekly_off_overrides_archivedById_idx" ON "weekly_off_overrides"("archivedById");

-- CreateIndex
CREATE UNIQUE INDEX "weekly_off_overrides_agencyId_scopeKind_scopeValue_key" ON "weekly_off_overrides"("agencyId", "scopeKind", "scopeValue") WHERE ("archivedAt" IS NULL);

-- AddForeignKey
ALTER TABLE "weekly_off_overrides" ADD CONSTRAINT "weekly_off_overrides_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "weekly_off_overrides" ADD CONSTRAINT "weekly_off_overrides_scopeUserId_fkey" FOREIGN KEY ("scopeUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "weekly_off_overrides" ADD CONSTRAINT "weekly_off_overrides_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "weekly_off_overrides" ADD CONSTRAINT "weekly_off_overrides_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Checks Prisma can't express, as on attendance_rule_overrides (D-2149) and leave_policy (D-078). The FK may later clear
-- scopeUserId (a deleted user), so for it only "set for EMPLOYEE alone" is checked.
ALTER TABLE "weekly_off_overrides" ADD CONSTRAINT "weekly_off_overrides_scope_check" CHECK (
  "scopeKind" <> 'AGENCY' AND "scopeValue" <> '' AND ("scopeKind" = 'EMPLOYEE' OR "scopeUserId" IS NULL)
);
ALTER TABLE "weekly_off_overrides" ADD CONSTRAINT "weekly_off_overrides_days_check" CHECK (
  "weeklyOffDays" <@ ARRAY[0,1,2,3,4,5,6] AND cardinality("weeklyOffDays") <= 6
);
