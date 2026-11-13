-- CreateEnum
CREATE TYPE "RequirementGender" AS ENUM ('ANY', 'MALE', 'FEMALE');

-- AlterTable
ALTER TABLE "requirements"
  ADD COLUMN "experienceMinYears" INTEGER,
  ADD COLUMN "experienceMaxYears" INTEGER,
  ADD COLUMN "salaryMinPaise" INTEGER,
  ADD COLUMN "salaryMaxPaise" INTEGER,
  ADD COLUMN "qualification" TEXT,
  ADD COLUMN "ageMin" INTEGER,
  ADD COLUMN "ageMax" INTEGER,
  ADD COLUMN "gender" "RequirementGender" NOT NULL DEFAULT 'ANY',
  ADD COLUMN "industry" TEXT,
  ADD COLUMN "feePercentBp" INTEGER,
  ADD COLUMN "replacementDays" INTEGER,
  ADD CONSTRAINT "requirements_jd_ranges_check" CHECK (
    ("experienceMinYears" IS NULL OR "experienceMinYears" >= 0)
    AND ("experienceMaxYears" IS NULL OR "experienceMaxYears" >= 0)
    AND ("experienceMinYears" IS NULL OR "experienceMaxYears" IS NULL OR "experienceMinYears" <= "experienceMaxYears")
    AND ("salaryMinPaise" IS NULL OR "salaryMinPaise" >= 0)
    AND ("salaryMaxPaise" IS NULL OR "salaryMaxPaise" >= 0)
    AND ("salaryMinPaise" IS NULL OR "salaryMaxPaise" IS NULL OR "salaryMinPaise" <= "salaryMaxPaise")
    AND ("ageMin" IS NULL OR "ageMin" >= 0)
    AND ("ageMax" IS NULL OR "ageMax" >= 0)
    AND ("ageMin" IS NULL OR "ageMax" IS NULL OR "ageMin" <= "ageMax")
    AND ("feePercentBp" IS NULL OR ("feePercentBp" >= 0 AND "feePercentBp" <= 10000))
    AND ("replacementDays" IS NULL OR "replacementDays" >= 0)
  );
