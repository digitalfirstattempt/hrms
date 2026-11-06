-- CreateTable
CREATE TABLE "vendor_onboarding_drafts" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "step" INTEGER NOT NULL DEFAULT 0,
    "data" JSONB NOT NULL,
    "linkTokenHash" TEXT,
    "linkExpiresAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "vendorId" TEXT,
    "discardedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_onboarding_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "vendor_onboarding_drafts_linkTokenHash_key" ON "vendor_onboarding_drafts"("linkTokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_onboarding_drafts_vendorId_key" ON "vendor_onboarding_drafts"("vendorId");

-- CreateIndex
CREATE INDEX "vendor_onboarding_drafts_ownerId_updatedAt_idx" ON "vendor_onboarding_drafts"("ownerId", "updatedAt");

-- AddForeignKey
ALTER TABLE "vendor_onboarding_drafts" ADD CONSTRAINT "vendor_onboarding_drafts_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_onboarding_drafts" ADD CONSTRAINT "vendor_onboarding_drafts_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A submitted draft names its vendor and nothing else; a draft is never both submitted and discarded; a link has an expiry and
-- an ended draft keeps no link and no input (T-875, D-384).
ALTER TABLE "vendor_onboarding_drafts"
  ADD CONSTRAINT "vendor_onboarding_drafts_submitted_vendor_check" CHECK (("submittedAt" IS NULL) = ("vendorId" IS NULL)),
  ADD CONSTRAINT "vendor_onboarding_drafts_one_end_check" CHECK ("submittedAt" IS NULL OR "discardedAt" IS NULL),
  ADD CONSTRAINT "vendor_onboarding_drafts_link_expiry_check" CHECK (("linkTokenHash" IS NULL) = ("linkExpiresAt" IS NULL)),
  ADD CONSTRAINT "vendor_onboarding_drafts_ended_clean_check" CHECK (("submittedAt" IS NULL AND "discardedAt" IS NULL) OR ("linkTokenHash" IS NULL AND "data" = '{}'::jsonb)),
  ADD CONSTRAINT "vendor_onboarding_drafts_step_check" CHECK ("step" BETWEEN 0 AND 3);
