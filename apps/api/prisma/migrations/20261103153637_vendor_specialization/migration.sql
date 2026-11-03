-- CreateEnum
CREATE TYPE "VendorSpecialty" AS ENUM ('BFSI', 'BPO', 'IT', 'SALES');

-- AlterTable
ALTER TABLE "vendors" ADD COLUMN     "preferredCities" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "sourcingCapacity" INTEGER,
ADD COLUMN     "specialties" "VendorSpecialty"[] NOT NULL DEFAULT ARRAY[]::"VendorSpecialty"[];

-- Sourcing capacity is a whole number of candidates a month, 1 to 10000 (T-876, D-213); the API checks the same bound.
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_sourcing_capacity_range" CHECK ("sourcingCapacity" IS NULL OR ("sourcingCapacity" BETWEEN 1 AND 10000));

-- At most 10 preferred cities (T-876, D-213).
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_preferred_cities_max" CHECK (cardinality("preferredCities") <= 10);
