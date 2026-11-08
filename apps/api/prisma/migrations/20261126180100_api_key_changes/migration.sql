-- CreateEnum
CREATE TYPE "ApiKeyChangeKind" AS ENUM ('CREATED', 'REVOKED');

-- CreateTable
CREATE TABLE "api_key_changes" (
    "id" TEXT NOT NULL,
    "apiKeyId" TEXT NOT NULL,
    "kind" "ApiKeyChangeKind" NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "api_key_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "api_key_changes_apiKeyId_createdAt_idx" ON "api_key_changes"("apiKeyId", "createdAt");

-- CreateIndex
CREATE INDEX "api_key_changes_changedById_idx" ON "api_key_changes"("changedById");

-- AddForeignKey
ALTER TABLE "api_key_changes" ADD CONSTRAINT "api_key_changes_apiKeyId_fkey" FOREIGN KEY ("apiKeyId") REFERENCES "api_keys"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_key_changes" ADD CONSTRAINT "api_key_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
