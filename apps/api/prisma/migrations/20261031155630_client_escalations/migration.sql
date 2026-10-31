-- CreateEnum
CREATE TYPE "ClientEscalationStatus" AS ENUM ('OPEN', 'RESOLVED');

-- CreateTable
CREATE TABLE "client_escalations" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "status" "ClientEscalationStatus" NOT NULL DEFAULT 'OPEN',
    "raisedById" TEXT NOT NULL,
    "resolutionNote" TEXT,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_escalations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_escalation_changes" (
    "id" TEXT NOT NULL,
    "escalationId" TEXT NOT NULL,
    "fromStatus" "ClientEscalationStatus",
    "toStatus" "ClientEscalationStatus" NOT NULL,
    "note" TEXT NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_escalation_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_escalations_clientId_status_idx" ON "client_escalations"("clientId", "status");

-- CreateIndex
CREATE INDEX "client_escalations_status_createdAt_idx" ON "client_escalations"("status", "createdAt");

-- CreateIndex
CREATE INDEX "client_escalations_raisedById_idx" ON "client_escalations"("raisedById");

-- CreateIndex
CREATE INDEX "client_escalations_resolvedById_idx" ON "client_escalations"("resolvedById");

-- CreateIndex
CREATE INDEX "client_escalation_changes_escalationId_idx" ON "client_escalation_changes"("escalationId");

-- CreateIndex
CREATE INDEX "client_escalation_changes_changedById_idx" ON "client_escalation_changes"("changedById");

-- AddForeignKey
ALTER TABLE "client_escalations" ADD CONSTRAINT "client_escalations_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_escalations" ADD CONSTRAINT "client_escalations_raisedById_fkey" FOREIGN KEY ("raisedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_escalations" ADD CONSTRAINT "client_escalations_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_escalation_changes" ADD CONSTRAINT "client_escalation_changes_escalationId_fkey" FOREIGN KEY ("escalationId") REFERENCES "client_escalations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_escalation_changes" ADD CONSTRAINT "client_escalation_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
