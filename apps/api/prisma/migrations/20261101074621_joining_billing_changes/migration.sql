-- CreateTable
CREATE TABLE "joining_billing_changes" (
    "id" TEXT NOT NULL,
    "joiningId" TEXT NOT NULL,
    "fromDays" INTEGER NOT NULL,
    "toDays" INTEGER NOT NULL,
    "changedById" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "joining_billing_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "joining_billing_changes_joiningId_idx" ON "joining_billing_changes"("joiningId");

-- CreateIndex
CREATE INDEX "joining_billing_changes_changedById_idx" ON "joining_billing_changes"("changedById");

-- AddForeignKey
ALTER TABLE "joining_billing_changes" ADD CONSTRAINT "joining_billing_changes_joiningId_fkey" FOREIGN KEY ("joiningId") REFERENCES "joinings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "joining_billing_changes" ADD CONSTRAINT "joining_billing_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A logged override is a real change inside the allowed range (T-806).
ALTER TABLE "joining_billing_changes" ADD CONSTRAINT "joining_billing_changes_days_range" CHECK ("fromDays" >= 0 AND "toDays" >= 0 AND "toDays" <= 3650 AND "fromDays" <> "toDays");
