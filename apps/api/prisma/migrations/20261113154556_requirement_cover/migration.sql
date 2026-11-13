-- CreateEnum
CREATE TYPE "RequirementCoverStatus" AS ENUM ('PENDING', 'ACTIVE', 'ENDED', 'CANCELLED');

-- CreateTable
CREATE TABLE "requirement_covers" (
    "id" TEXT NOT NULL,
    "requirementId" TEXT NOT NULL,
    "fromUserId" TEXT NOT NULL,
    "toUserId" TEXT NOT NULL,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE NOT NULL,
    "status" "RequirementCoverStatus" NOT NULL DEFAULT 'PENDING',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "requirement_covers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "requirement_covers_requirementId_idx" ON "requirement_covers"("requirementId");

-- CreateIndex
CREATE INDEX "requirement_covers_fromUserId_idx" ON "requirement_covers"("fromUserId");

-- CreateIndex
CREATE INDEX "requirement_covers_toUserId_idx" ON "requirement_covers"("toUserId");

-- CreateIndex
CREATE INDEX "requirement_covers_createdById_idx" ON "requirement_covers"("createdById");

-- CreateIndex
CREATE INDEX "requirement_covers_status_startsOn_idx" ON "requirement_covers"("status", "startsOn");

-- CreateIndex
CREATE INDEX "requirement_covers_status_endsOn_idx" ON "requirement_covers"("status", "endsOn");

-- AddForeignKey
ALTER TABLE "requirement_covers" ADD CONSTRAINT "requirement_covers_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_covers" ADD CONSTRAINT "requirement_covers_fromUserId_fkey" FOREIGN KEY ("fromUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_covers" ADD CONSTRAINT "requirement_covers_toUserId_fkey" FOREIGN KEY ("toUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_covers" ADD CONSTRAINT "requirement_covers_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
