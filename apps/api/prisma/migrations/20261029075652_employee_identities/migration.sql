-- CreateEnum
CREATE TYPE "EmployeeIdentityField" AS ENUM ('AADHAAR', 'PAN', 'BANK_ACCOUNT', 'BANK_NAME', 'IFSC', 'ACCOUNT_HOLDER_NAME');

-- CreateEnum
CREATE TYPE "EmployeeIdentityEventKind" AS ENUM ('REVEALED', 'CHANGED');

-- CreateTable
CREATE TABLE "employee_identities" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "aadhaarCipher" TEXT,
    "panCipher" TEXT,
    "bankAccountCipher" TEXT,
    "bankName" TEXT,
    "ifsc" TEXT,
    "accountHolderName" TEXT,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_identities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_identity_events" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "field" "EmployeeIdentityField" NOT NULL,
    "kind" "EmployeeIdentityEventKind" NOT NULL,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_identity_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "employee_identities_userId_key" ON "employee_identities"("userId");

-- CreateIndex
CREATE INDEX "employee_identities_updatedById_idx" ON "employee_identities"("updatedById");

-- CreateIndex
CREATE INDEX "employee_identity_events_employeeId_createdAt_idx" ON "employee_identity_events"("employeeId", "createdAt");

-- CreateIndex
CREATE INDEX "employee_identity_events_actorId_idx" ON "employee_identity_events"("actorId");

-- AddForeignKey
ALTER TABLE "employee_identities" ADD CONSTRAINT "employee_identities_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_identities" ADD CONSTRAINT "employee_identities_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_identity_events" ADD CONSTRAINT "employee_identity_events_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_identity_events" ADD CONSTRAINT "employee_identity_events_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
