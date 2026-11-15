-- CreateEnum
CREATE TYPE "PayoutTermKind" AS ENUM ('FLAT_PER_JOINING', 'CLOSURE_SLAB', 'PERCENT_OF_REVENUE');

-- CreateTable
CREATE TABLE "requirement_payout_terms" (
    "id" TEXT NOT NULL,
    "requirementId" TEXT NOT NULL,
    "userId" TEXT,
    "vendorId" TEXT,
    "kind" "PayoutTermKind" NOT NULL,
    "amountPaise" INTEGER,
    "basisPoints" INTEGER,
    "slabs" JSONB,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "requirement_payout_terms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "requirement_payout_term_changes" (
    "id" TEXT NOT NULL,
    "requirementId" TEXT NOT NULL,
    "userId" TEXT,
    "vendorId" TEXT,
    "fromValue" JSONB,
    "toValue" JSONB,
    "changedById" TEXT NOT NULL,
    "termId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "requirement_payout_term_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "requirement_payout_terms_userId_idx" ON "requirement_payout_terms"("userId");

-- CreateIndex
CREATE INDEX "requirement_payout_terms_vendorId_idx" ON "requirement_payout_terms"("vendorId");

-- CreateIndex
CREATE INDEX "requirement_payout_terms_updatedById_idx" ON "requirement_payout_terms"("updatedById");

-- CreateIndex
CREATE UNIQUE INDEX "requirement_payout_terms_requirementId_userId_key" ON "requirement_payout_terms"("requirementId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "requirement_payout_terms_requirementId_vendorId_key" ON "requirement_payout_terms"("requirementId", "vendorId");

-- CreateIndex
CREATE INDEX "requirement_payout_term_changes_requirementId_createdAt_idx" ON "requirement_payout_term_changes"("requirementId", "createdAt");

-- CreateIndex
CREATE INDEX "requirement_payout_term_changes_changedById_idx" ON "requirement_payout_term_changes"("changedById");

-- CreateIndex
CREATE INDEX "requirement_payout_term_changes_termId_idx" ON "requirement_payout_term_changes"("termId");

-- T-1733: a term is for exactly one recruiter or one vendor, and only the field of its kind is set.
ALTER TABLE "requirement_payout_terms"
  ADD CONSTRAINT "requirement_payout_terms_party_check"
  CHECK (("userId" IS NOT NULL) <> ("vendorId" IS NOT NULL));
ALTER TABLE "requirement_payout_terms"
  ADD CONSTRAINT "requirement_payout_terms_kind_check"
  CHECK (
    ("kind" = 'FLAT_PER_JOINING' AND "amountPaise" > 0 AND "basisPoints" IS NULL AND "slabs" IS NULL)
    OR ("kind" = 'PERCENT_OF_REVENUE' AND "basisPoints" BETWEEN 1 AND 10000 AND "amountPaise" IS NULL AND "slabs" IS NULL)
    OR ("kind" = 'CLOSURE_SLAB' AND "slabs" IS NOT NULL AND "amountPaise" IS NULL AND "basisPoints" IS NULL)
  );

-- AddForeignKey
ALTER TABLE "requirement_payout_terms" ADD CONSTRAINT "requirement_payout_terms_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_payout_terms" ADD CONSTRAINT "requirement_payout_terms_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_payout_terms" ADD CONSTRAINT "requirement_payout_terms_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_payout_terms" ADD CONSTRAINT "requirement_payout_terms_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_payout_term_changes" ADD CONSTRAINT "requirement_payout_term_changes_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_payout_term_changes" ADD CONSTRAINT "requirement_payout_term_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_payout_term_changes" ADD CONSTRAINT "requirement_payout_term_changes_termId_fkey" FOREIGN KEY ("termId") REFERENCES "requirement_payout_terms"("id") ON DELETE SET NULL ON UPDATE CASCADE;
