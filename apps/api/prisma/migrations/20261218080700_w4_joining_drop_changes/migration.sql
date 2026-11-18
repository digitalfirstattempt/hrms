-- CreateTable
CREATE TABLE "joining_drop_changes" (
    "id" TEXT NOT NULL,
    "joiningId" TEXT NOT NULL,
    "fromDate" DATE,
    "toDate" DATE NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "joining_drop_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "joining_drop_changes_joiningId_idx" ON "joining_drop_changes"("joiningId");

-- CreateIndex
CREATE INDEX "joining_drop_changes_changedById_idx" ON "joining_drop_changes"("changedById");

-- CreateIndex
CREATE INDEX "joining_drop_changes_createdAt_idx" ON "joining_drop_changes"("createdAt");

-- AddForeignKey
ALTER TABLE "joining_drop_changes" ADD CONSTRAINT "joining_drop_changes_joiningId_fkey" FOREIGN KEY ("joiningId") REFERENCES "joinings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "joining_drop_changes" ADD CONSTRAINT "joining_drop_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
