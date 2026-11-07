-- T-1582 (D-834): log of an agency changing its billing details. Additive.
CREATE TABLE "agency_billing_changes" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "fields" TEXT NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agency_billing_changes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "agency_billing_changes_agencyId_createdAt_idx" ON "agency_billing_changes"("agencyId", "createdAt");

CREATE INDEX "agency_billing_changes_changedById_idx" ON "agency_billing_changes"("changedById");

ALTER TABLE "agency_billing_changes" ADD CONSTRAINT "agency_billing_changes_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "agency_billing_changes" ADD CONSTRAINT "agency_billing_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
