-- CreateTable
CREATE TABLE "client_inquiry_route_changes" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "source" "InquirySource",
    "clientId" TEXT,
    "fromAssigneeId" TEXT,
    "toAssigneeId" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_inquiry_route_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_inquiry_route_changes_agencyId_createdAt_idx" ON "client_inquiry_route_changes"("agencyId", "createdAt");

-- CreateIndex
CREATE INDEX "client_inquiry_route_changes_clientId_idx" ON "client_inquiry_route_changes"("clientId");

-- CreateIndex
CREATE INDEX "client_inquiry_route_changes_fromAssigneeId_idx" ON "client_inquiry_route_changes"("fromAssigneeId");

-- CreateIndex
CREATE INDEX "client_inquiry_route_changes_toAssigneeId_idx" ON "client_inquiry_route_changes"("toAssigneeId");

-- CreateIndex
CREATE INDEX "client_inquiry_route_changes_changedById_idx" ON "client_inquiry_route_changes"("changedById");

-- AddForeignKey
ALTER TABLE "client_inquiry_route_changes" ADD CONSTRAINT "client_inquiry_route_changes_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_inquiry_route_changes" ADD CONSTRAINT "client_inquiry_route_changes_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_inquiry_route_changes" ADD CONSTRAINT "client_inquiry_route_changes_fromAssigneeId_fkey" FOREIGN KEY ("fromAssigneeId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_inquiry_route_changes" ADD CONSTRAINT "client_inquiry_route_changes_toAssigneeId_fkey" FOREIGN KEY ("toAssigneeId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_inquiry_route_changes" ADD CONSTRAINT "client_inquiry_route_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A change is about a source rule or a client rule, never both (like client_inquiry_routes), and changes something.
ALTER TABLE "client_inquiry_route_changes" ADD CONSTRAINT "client_inquiry_route_changes_target_check" CHECK (
  ("source" IS NULL) <> ("clientId" IS NULL)
  AND ("fromAssigneeId" IS NOT NULL OR "toAssigneeId" IS NOT NULL)
);
