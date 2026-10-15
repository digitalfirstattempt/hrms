-- CreateEnum
CREATE TYPE "UserChangeKind" AS ENUM ('ROLE', 'REPORTING_LINE', 'ARCHIVE');

-- CreateTable
CREATE TABLE "user_changes" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "UserChangeKind" NOT NULL,
    "fromRole" "Role",
    "toRole" "Role",
    "fromReportsToId" TEXT,
    "toReportsToId" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_changes_userId_createdAt_idx" ON "user_changes"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "user_changes_changedById_idx" ON "user_changes"("changedById");

-- CreateIndex
CREATE INDEX "user_changes_fromReportsToId_idx" ON "user_changes"("fromReportsToId");

-- CreateIndex
CREATE INDEX "user_changes_toReportsToId_idx" ON "user_changes"("toReportsToId");

-- AddForeignKey
ALTER TABLE "user_changes" ADD CONSTRAINT "user_changes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_changes" ADD CONSTRAINT "user_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_changes" ADD CONSTRAINT "user_changes_fromReportsToId_fkey" FOREIGN KEY ("fromReportsToId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_changes" ADD CONSTRAINT "user_changes_toReportsToId_fkey" FOREIGN KEY ("toReportsToId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A row describes one kind of change: a role change has both roles and no line, a line move has no roles,
-- an archive has neither. A role change always changes the role; a line move always changes the line.
ALTER TABLE "user_changes" ADD CONSTRAINT "user_changes_kind_columns" CHECK (
  CASE "kind"
    WHEN 'ROLE' THEN "fromRole" IS NOT NULL AND "toRole" IS NOT NULL AND "fromRole" <> "toRole"
      AND "fromReportsToId" IS NULL AND "toReportsToId" IS NULL
    WHEN 'REPORTING_LINE' THEN "fromRole" IS NULL AND "toRole" IS NULL
      AND "fromReportsToId" IS DISTINCT FROM "toReportsToId"
    WHEN 'ARCHIVE' THEN "fromRole" IS NULL AND "toRole" IS NULL
      AND "fromReportsToId" IS NULL AND "toReportsToId" IS NULL
  END
);
