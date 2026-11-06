-- CreateEnum
CREATE TYPE "FeeRevisionStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateTable
CREATE TABLE "client_fee_revisions" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "model" "ClientCommercialModel" NOT NULL,
    "feePaise" INTEGER,
    "feeBasisPoints" INTEGER,
    "minFeePaise" INTEGER,
    "feeBase" "StaffingFeeBase",
    "feeRules" JSONB,
    "status" "FeeRevisionStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "decisionNote" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_fee_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_fee_revision_changes" (
    "id" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "fromStatus" "FeeRevisionStatus",
    "toStatus" "FeeRevisionStatus" NOT NULL,
    "note" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_fee_revision_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_fee_revisions_clientId_status_effectiveFrom_idx" ON "client_fee_revisions"("clientId", "status", "effectiveFrom");

-- CreateIndex
CREATE INDEX "client_fee_revisions_requestedById_idx" ON "client_fee_revisions"("requestedById");

-- CreateIndex
CREATE INDEX "client_fee_revisions_decidedById_idx" ON "client_fee_revisions"("decidedById");

-- CreateIndex
CREATE INDEX "client_fee_revisions_createdAt_idx" ON "client_fee_revisions"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "client_fee_revisions_clientId_key" ON "client_fee_revisions"("clientId") WHERE ("status" = 'PENDING');

-- CreateIndex
CREATE INDEX "client_fee_revision_changes_revisionId_idx" ON "client_fee_revision_changes"("revisionId");

-- CreateIndex
CREATE INDEX "client_fee_revision_changes_changedById_idx" ON "client_fee_revision_changes"("changedById");

-- CreateIndex
CREATE INDEX "client_fee_revision_changes_createdAt_idx" ON "client_fee_revision_changes"("createdAt");

-- AddForeignKey
ALTER TABLE "client_fee_revisions" ADD CONSTRAINT "client_fee_revisions_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_fee_revisions" ADD CONSTRAINT "client_fee_revisions_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_fee_revisions" ADD CONSTRAINT "client_fee_revisions_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_fee_revision_changes" ADD CONSTRAINT "client_fee_revision_changes_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "client_fee_revisions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_fee_revision_changes" ADD CONSTRAINT "client_fee_revision_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The terms must hold together, as on `clients` (T-893, T-894); the API checks the same rules with
-- `commercialTermsError`. The model is compared as text, like `clients_commercial_terms`.
ALTER TABLE "client_fee_revisions" ADD CONSTRAINT "client_fee_revisions_terms" CHECK (
  ("feeBasisPoints" IS NULL OR "feeBasisPoints" BETWEEN 1 AND 10000)
  AND ("minFeePaise" IS NULL OR "minFeePaise" >= 0)
  AND ("model"::text IN ('SLAB', 'MILESTONE') OR "feeRules" IS NULL)
  AND (("model"::text IN ('PERCENT_OF_CTC', 'MARKUP', 'COST_PLUS')) = ("feeBasisPoints" IS NOT NULL))
  AND (("model"::text IN ('MARKUP', 'COST_PLUS')) = ("feeBase" IS NOT NULL))
);

-- A decided revision has a decider and a time; a waiting one has neither.
ALTER TABLE "client_fee_revisions" ADD CONSTRAINT "client_fee_revisions_decision" CHECK (
  ("status" IN ('APPROVED', 'REJECTED')) = ("decidedById" IS NOT NULL)
  AND ("status" IN ('APPROVED', 'REJECTED')) = ("decidedAt" IS NOT NULL)
);

-- BACKFILL (T-895, D-336). Every client gets approved revisions from its saved history, so "the fee
-- in force on a day" has the right answer for past months. A client with snapshots (T-893, D-268)
-- gets one revision per snapshot, starting on the India day the snapshot was taken; the first one
-- starts on the day the client was created, because the terms before it are not recorded. A client
-- with no snapshot gets one revision of its live terms from its created day. Nothing is changed or
-- deleted. Guarded so running it again adds nothing.
INSERT INTO "client_fee_revisions" (
  "id", "clientId", "effectiveFrom", "model", "feePaise", "feeBasisPoints", "minFeePaise", "feeBase",
  "feeRules", "status", "reason", "requestedById", "decidedById", "decidedAt", "createdAt", "updatedAt"
)
SELECT gen_random_uuid(), s."clientId",
  CASE WHEN s."version" = (SELECT MIN(f."version") FROM "client_commercial_snapshots" f WHERE f."clientId" = s."clientId")
    THEN LEAST((c."createdAt" AT TIME ZONE 'Asia/Kolkata')::date, (s."createdAt" AT TIME ZONE 'Asia/Kolkata')::date)
    ELSE (s."createdAt" AT TIME ZONE 'Asia/Kolkata')::date END,
  s."model", s."feePaise", s."feeBasisPoints", s."minFeePaise", s."feeBase", s."feeRules", 'APPROVED',
  'Terms saved before dated revisions began (version ' || s."version" || ').',
  s."changedById", s."changedById", s."createdAt", s."createdAt", now()
FROM "client_commercial_snapshots" s
JOIN "clients" c ON c."id" = s."clientId"
WHERE NOT EXISTS (SELECT 1 FROM "client_fee_revisions" r WHERE r."clientId" = s."clientId");

INSERT INTO "client_fee_revisions" (
  "id", "clientId", "effectiveFrom", "model", "feePaise", "feeBasisPoints", "minFeePaise", "feeBase",
  "feeRules", "status", "reason", "requestedById", "decidedById", "decidedAt", "createdAt", "updatedAt"
)
SELECT gen_random_uuid(), c."id", (c."createdAt" AT TIME ZONE 'Asia/Kolkata')::date, c."commercialModel",
  c."feePaise", c."feeBasisPoints", c."minFeePaise", c."feeBase", c."feeRules", 'APPROVED',
  'Terms in place when dated revisions began.', c."createdById", c."createdById", c."createdAt", c."createdAt", now()
FROM "clients" c
WHERE NOT EXISTS (SELECT 1 FROM "client_fee_revisions" r WHERE r."clientId" = c."id");

INSERT INTO "client_fee_revision_changes" ("id", "revisionId", "fromStatus", "toStatus", "note", "changedById", "createdAt", "updatedAt")
SELECT gen_random_uuid(), r."id", NULL, 'APPROVED', r."reason", r."requestedById", r."createdAt", now()
FROM "client_fee_revisions" r
WHERE NOT EXISTS (SELECT 1 FROM "client_fee_revision_changes" h WHERE h."revisionId" = r."id");
