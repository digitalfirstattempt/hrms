-- CreateEnum
CREATE TYPE "RequirementAssignmentAction" AS ENUM ('ASSIGNED', 'REMOVED');

-- CreateTable
CREATE TABLE "client_changes" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "fromManagerId" TEXT,
    "toManagerId" TEXT NOT NULL,
    "fromStatus" "ClientStatus",
    "toStatus" "ClientStatus" NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "requirement_assignment_changes" (
    "id" TEXT NOT NULL,
    "requirementId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "action" "RequirementAssignmentAction" NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "requirement_assignment_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_changes_clientId_idx" ON "client_changes"("clientId");

-- CreateIndex
CREATE INDEX "client_changes_fromManagerId_idx" ON "client_changes"("fromManagerId");

-- CreateIndex
CREATE INDEX "client_changes_toManagerId_idx" ON "client_changes"("toManagerId");

-- CreateIndex
CREATE INDEX "client_changes_changedById_idx" ON "client_changes"("changedById");

-- CreateIndex
CREATE INDEX "requirement_assignment_changes_requirementId_idx" ON "requirement_assignment_changes"("requirementId");

-- CreateIndex
CREATE INDEX "requirement_assignment_changes_userId_idx" ON "requirement_assignment_changes"("userId");

-- CreateIndex
CREATE INDEX "requirement_assignment_changes_changedById_idx" ON "requirement_assignment_changes"("changedById");

-- AddForeignKey
ALTER TABLE "client_changes" ADD CONSTRAINT "client_changes_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_changes" ADD CONSTRAINT "client_changes_fromManagerId_fkey" FOREIGN KEY ("fromManagerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_changes" ADD CONSTRAINT "client_changes_toManagerId_fkey" FOREIGN KEY ("toManagerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_changes" ADD CONSTRAINT "client_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_assignment_changes" ADD CONSTRAINT "requirement_assignment_changes_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_assignment_changes" ADD CONSTRAINT "requirement_assignment_changes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_assignment_changes" ADD CONSTRAINT "requirement_assignment_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
