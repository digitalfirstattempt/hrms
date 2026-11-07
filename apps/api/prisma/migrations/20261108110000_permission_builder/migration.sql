-- CreateEnum
CREATE TYPE "PermissionEffect" AS ENUM ('GRANT', 'DENY');

-- CreateTable
CREATE TABLE "permission_overrides" (
    "id" TEXT NOT NULL,
    "role" "Role",
    "userId" TEXT,
    "module" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "effect" "PermissionEffect" NOT NULL,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "permission_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permission_changes" (
    "id" TEXT NOT NULL,
    "role" "Role",
    "userId" TEXT,
    "module" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "fromEffect" "PermissionEffect",
    "toEffect" "PermissionEffect",
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "permission_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "permission_overrides_role_module_action_idx" ON "permission_overrides"("role", "module", "action");

-- CreateIndex
CREATE INDEX "permission_overrides_userId_idx" ON "permission_overrides"("userId");

-- CreateIndex
CREATE INDEX "permission_overrides_updatedById_idx" ON "permission_overrides"("updatedById");

-- CreateIndex
CREATE INDEX "permission_changes_createdAt_idx" ON "permission_changes"("createdAt");

-- CreateIndex
CREATE INDEX "permission_changes_changedById_idx" ON "permission_changes"("changedById");

-- CreateIndex
CREATE INDEX "permission_changes_userId_idx" ON "permission_changes"("userId");

-- AddForeignKey
ALTER TABLE "permission_overrides" ADD CONSTRAINT "permission_overrides_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permission_overrides" ADD CONSTRAINT "permission_overrides_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permission_changes" ADD CONSTRAINT "permission_changes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permission_changes" ADD CONSTRAINT "permission_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A role-level override names a role, a personal one a person: exactly one.
ALTER TABLE "permission_overrides" ADD CONSTRAINT "permission_overrides_one_subject" CHECK (("role" IS NOT NULL) <> ("userId" IS NOT NULL));
ALTER TABLE "permission_changes" ADD CONSTRAINT "permission_changes_one_subject" CHECK (NOT ("role" IS NOT NULL AND "userId" IS NOT NULL));
-- The Owner always holds everything, so no role-level override targets BOSS.
ALTER TABLE "permission_overrides" ADD CONSTRAINT "permission_overrides_not_owner_role" CHECK ("role" IS NULL OR "role" <> 'BOSS');

-- One override per subject, module and action.
CREATE UNIQUE INDEX "permission_overrides_role_key" ON "permission_overrides"("role", "module", "action") WHERE "role" IS NOT NULL;
CREATE UNIQUE INDEX "permission_overrides_user_key" ON "permission_overrides"("userId", "module", "action") WHERE "userId" IS NOT NULL;
