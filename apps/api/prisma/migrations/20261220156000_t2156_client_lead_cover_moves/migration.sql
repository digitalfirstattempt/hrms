-- CreateTable
CREATE TABLE "client_lead_cover_moves" (
    "id" TEXT NOT NULL,
    "coverId" TEXT NOT NULL,
    "prospectId" TEXT NOT NULL,
    "inquiryId" TEXT,
    "back" BOOLEAN NOT NULL DEFAULT false,
    "fromUserId" TEXT NOT NULL,
    "toUserId" TEXT NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_lead_cover_moves_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_lead_cover_moves_coverId_back_idx" ON "client_lead_cover_moves"("coverId", "back");

-- CreateIndex
CREATE INDEX "client_lead_cover_moves_prospectId_idx" ON "client_lead_cover_moves"("prospectId");

-- CreateIndex
CREATE INDEX "client_lead_cover_moves_inquiryId_idx" ON "client_lead_cover_moves"("inquiryId");

-- CreateIndex
CREATE INDEX "client_lead_cover_moves_fromUserId_idx" ON "client_lead_cover_moves"("fromUserId");

-- CreateIndex
CREATE INDEX "client_lead_cover_moves_toUserId_idx" ON "client_lead_cover_moves"("toUserId");

-- CreateIndex
CREATE INDEX "client_lead_cover_moves_changedById_idx" ON "client_lead_cover_moves"("changedById");

-- AddForeignKey
ALTER TABLE "client_lead_cover_moves" ADD CONSTRAINT "client_lead_cover_moves_coverId_fkey" FOREIGN KEY ("coverId") REFERENCES "client_covers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_lead_cover_moves" ADD CONSTRAINT "client_lead_cover_moves_prospectId_fkey" FOREIGN KEY ("prospectId") REFERENCES "client_prospects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_lead_cover_moves" ADD CONSTRAINT "client_lead_cover_moves_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "client_inquiries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_lead_cover_moves" ADD CONSTRAINT "client_lead_cover_moves_fromUserId_fkey" FOREIGN KEY ("fromUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_lead_cover_moves" ADD CONSTRAINT "client_lead_cover_moves_toUserId_fkey" FOREIGN KEY ("toUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_lead_cover_moves" ADD CONSTRAINT "client_lead_cover_moves_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
