-- CreateTable
CREATE TABLE "payslips" (
    "id" TEXT NOT NULL,
    "code" SERIAL NOT NULL,
    "userId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "grossPaise" INTEGER NOT NULL,
    "generatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payslips_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payslips_code_key" ON "payslips"("code");

-- CreateIndex
CREATE INDEX "payslips_month_idx" ON "payslips"("month");

-- CreateIndex
CREATE INDEX "payslips_generatedById_idx" ON "payslips"("generatedById");

-- CreateIndex
CREATE UNIQUE INDEX "payslips_userId_month_key" ON "payslips"("userId", "month");

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_generatedById_fkey" FOREIGN KEY ("generatedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A payslip always pays a positive amount, and its month is the first day of a month (T-504, D-024).
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_gross_paise_positive" CHECK ("grossPaise" > 0);
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_month_first_day" CHECK (EXTRACT(DAY FROM "month") = 1);
