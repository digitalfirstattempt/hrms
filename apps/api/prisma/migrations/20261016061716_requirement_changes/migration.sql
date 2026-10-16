-- CreateTable
CREATE TABLE "requirement_changes" (
    "id" TEXT NOT NULL,
    "requirementId" TEXT NOT NULL,
    "fromStatus" "RequirementStatus" NOT NULL,
    "toStatus" "RequirementStatus" NOT NULL,
    "fromOpenings" INTEGER NOT NULL,
    "toOpenings" INTEGER NOT NULL,
    "fromPriority" "RequirementPriority" NOT NULL,
    "toPriority" "RequirementPriority" NOT NULL,
    "fromFeePaise" INTEGER,
    "toFeePaise" INTEGER,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "requirement_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "requirement_changes_requirementId_idx" ON "requirement_changes"("requirementId");

-- CreateIndex
CREATE INDEX "requirement_changes_changedById_idx" ON "requirement_changes"("changedById");

-- AddForeignKey
ALTER TABLE "requirement_changes" ADD CONSTRAINT "requirement_changes_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_changes" ADD CONSTRAINT "requirement_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
