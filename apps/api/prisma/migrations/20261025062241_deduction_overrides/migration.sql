-- AlterTable
ALTER TABLE "deduction_components" ADD COLUMN     "appliesToEmployeeTypes" "EmployeeType"[] DEFAULT ARRAY[]::"EmployeeType"[],
ADD COLUMN     "appliesToRoles" "Role"[] DEFAULT ARRAY[]::"Role"[];

-- CreateTable
CREATE TABLE "deduction_overrides" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "componentId" TEXT NOT NULL,
    "exempt" BOOLEAN NOT NULL,
    "kind" "DeductionKind",
    "value" INTEGER,
    "capPaise" INTEGER,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "deduction_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deduction_override_changes" (
    "id" TEXT NOT NULL,
    "overrideId" TEXT NOT NULL,
    "action" "DeductionComponentAction" NOT NULL,
    "fromValue" JSONB,
    "toValue" JSONB NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "deduction_override_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "deduction_overrides_componentId_idx" ON "deduction_overrides"("componentId");

-- CreateIndex
CREATE INDEX "deduction_overrides_createdById_idx" ON "deduction_overrides"("createdById");

-- CreateIndex
CREATE UNIQUE INDEX "deduction_overrides_userId_componentId_key" ON "deduction_overrides"("userId", "componentId") WHERE ("archivedAt" IS NULL);

-- CreateIndex
CREATE INDEX "deduction_override_changes_overrideId_createdAt_idx" ON "deduction_override_changes"("overrideId", "createdAt");

-- CreateIndex
CREATE INDEX "deduction_override_changes_changedById_idx" ON "deduction_override_changes"("changedById");

-- AddForeignKey
ALTER TABLE "deduction_overrides" ADD CONSTRAINT "deduction_overrides_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deduction_overrides" ADD CONSTRAINT "deduction_overrides_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "deduction_components"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deduction_overrides" ADD CONSTRAINT "deduction_overrides_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deduction_override_changes" ADD CONSTRAINT "deduction_override_changes_overrideId_fkey" FOREIGN KEY ("overrideId") REFERENCES "deduction_overrides"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deduction_override_changes" ADD CONSTRAINT "deduction_override_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- T-752, D-084: an exempt override has no rate; any other has a kind and a value, a cap only on a percentage.
ALTER TABLE "deduction_overrides" ADD CONSTRAINT "deduction_overrides_shape" CHECK (
  ("exempt" AND "kind" IS NULL AND "value" IS NULL AND "capPaise" IS NULL)
  OR (NOT "exempt" AND "kind" IS NOT NULL AND "value" IS NOT NULL AND "value" > 0
      AND ("kind" = 'PERCENT_OF_GROSS' AND "value" <= 10000 OR "kind" = 'FLAT_PAISE' AND "capPaise" IS NULL)
      AND ("capPaise" IS NULL OR "capPaise" > 0))
);
