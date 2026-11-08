-- CreateTable
CREATE TABLE "client_extra_defaults" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "kind" "StaffingExtraKind" NOT NULL,
    "treatment" "StaffingExtraTreatment" NOT NULL,
    "markupBasisPoints" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_extra_defaults_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "client_extra_defaults_clientId_kind_key" ON "client_extra_defaults"("clientId", "kind");

-- AddForeignKey
ALTER TABLE "client_extra_defaults" ADD CONSTRAINT "client_extra_defaults_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A markup default carries basis points 1 to 10000, a pass-through none (the same rule as an amount, D-388).
ALTER TABLE "client_extra_defaults" ADD CONSTRAINT "client_extra_defaults_treatment_check" CHECK (
  ("treatment" = 'PASS_THROUGH' AND "markupBasisPoints" IS NULL)
  OR ("treatment" = 'MARKUP' AND "markupBasisPoints" BETWEEN 1 AND 10000)
);
